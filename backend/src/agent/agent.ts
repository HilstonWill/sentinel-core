// El agente Sentinel: Claude + herramientas de lectura de Wallbit + una herramienta para PROPONER planes.
// Comprar nunca es una herramienta del modelo: lo hace plans.executePlan() cuando la persona confirma.
import Anthropic from "@anthropic-ai/sdk";
import { config, tradesAreReal } from "../config.js";
import { wallbit } from "../wallbit/index.js";
import { extractTxRows, getCashSnapshot, isoDate, matchBrand, normalizeTx } from "../wallbit/normalize.js";
import { createPlan, spentToday, type Plan } from "./plans.js";
import { chatRules } from "./rules.js";
import { checkPlan, describePolicy, type PlannedOrder } from "./policy.js";

// Claude es opcional: sin ANTHROPIC_API_KEY el agente usa el motor de reglas (rules.ts).
let client: Anthropic | undefined;
const claude = () => (client ??= new Anthropic());
type MessageParam = Anthropic.Beta.Messages.BetaMessageParam;
type ToolResult = Anthropic.Beta.Messages.BetaToolResultBlockParam;

const MAX_STEPS = 12;

// ─── Herramientas ────────────────────────────────────────────
const tools: Anthropic.Beta.Messages.BetaTool[] = [
  {
    name: "get_balances",
    description:
      "Saldo de la cuenta corriente (DEFAULT), efectivo disponible en la cuenta de inversión y acciones que ya tiene la persona.",
    input_schema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "get_transactions",
    description:
      "Transacciones recientes de la cuenta (gastos con tarjeta, depósitos, etc.), con una pista de la empresa que cotiza detrás de cada comercio. Úsala para saber en qué gasta la persona.",
    input_schema: {
      type: "object",
      properties: {
        days: { type: "integer", minimum: 1, maximum: 365, description: "Cuántos días hacia atrás revisar (por defecto 30)." },
        page: { type: "integer", minimum: 1, description: "Página de resultados (50 por página)." },
      },
      additionalProperties: false,
    },
  },
  {
    name: "search_assets",
    description:
      "Busca acciones y ETFs disponibles para comprar en Wallbit por nombre, ticker o palabra clave, o por categoría. Úsala para confirmar que un ticker existe en Wallbit antes de proponerlo.",
    input_schema: {
      type: "object",
      properties: {
        search: { type: "string", description: "Texto a buscar: nombre de empresa, ticker o palabra clave." },
        category: {
          type: "string",
          enum: ["MOST_POPULAR", "ETF", "DIVIDENDS", "TECHNOLOGY", "HEALTH", "CONSUMER_GOODS", "ENERGY_AND_WATER", "FINANCE", "REAL_ESTATE", "TREASURY_BILLS", "VIDEOGAMES", "ARGENTINA_ADR"],
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "get_asset",
    description: "Ficha de una acción o ETF por ticker: precio actual, sector, capitalización, descripción y dividendos.",
    input_schema: {
      type: "object",
      properties: { symbol: { type: "string", description: "Ticker, p. ej. UBER" } },
      required: ["symbol"],
      additionalProperties: false,
    },
  },
  {
    name: "propose_investment_plan",
    description:
      "Registra una propuesta de compra para que la persona la confirme. NO ejecuta nada. Valida las reglas de Sentinel y el saldo; si algo no cumple, devuelve los errores para que ajustes la propuesta. Solo compras a mercado por monto en USD.",
    input_schema: {
      type: "object",
      properties: {
        summary: { type: "string", description: "Una frase que resume la idea del plan." },
        orders: {
          type: "array",
          minItems: 1,
          items: {
            type: "object",
            properties: {
              symbol: { type: "string", description: "Ticker verificado en Wallbit" },
              amount_usd: { type: "number", description: "Monto en USD a invertir" },
              reason: { type: "string", description: "Por qué esta compra (p. ej. 'gastaste 61 USD en Uber este mes')" },
            },
            required: ["symbol", "amount_usd", "reason"],
            additionalProperties: false,
          },
        },
      },
      required: ["summary", "orders"],
      additionalProperties: false,
    },
  },
];

const STEP_LABELS: Record<string, string> = {
  get_balances: "Revisando tu saldo",
  get_transactions: "Analizando tus gastos",
  search_assets: "Buscando empresas en Wallbit",
  get_asset: "Consultando la ficha de la acción",
  propose_investment_plan: "Armando el plan de inversión",
};

type Input = Record<string, unknown>;

async function runTool(name: string, input: Input, sessionId: string, turn: { plan?: Plan }): Promise<unknown> {
  switch (name) {
    case "get_balances": {
      const cash = await getCashSnapshot(wallbit);
      return {
        cuenta_corriente_usd: cash.checkingUsd,
        efectivo_inversion_usd: cash.investmentCashUsd ?? "desconocido",
        posiciones: cash.portfolio.positions,
        invertido_hoy_por_sentinel_usd: spentToday(),
      };
    }
    case "get_transactions": {
      const days = clampInt(input.days, 1, 365, 30);
      const page = clampInt(input.page, 1, 1000, 1);
      const raw = await wallbit.transactions({ from_date: isoDate(new Date(Date.now() - days * 86_400_000)), limit: 50, page });
      const rows = extractTxRows(raw);
      const txs = rows.map(normalizeTx).filter(Boolean).map((t) => {
        const hint = matchBrand(t!.merchant);
        return { ...t, empresa: hint.brand, ticker_sugerido: hint.symbol ?? null };
      });
      // Si el formato no se reconoce, devolvemos las filas crudas para que el modelo las interprete.
      return { dias: days, pagina: page, transacciones: txs.length ? txs : rows.slice(0, 50) };
    }
    case "search_assets": {
      const search = typeof input.search === "string" ? input.search.slice(0, 100) : undefined;
      const category = typeof input.category === "string" ? input.category : undefined;
      return wallbit.listAssets({ search, category, limit: 10 });
    }
    case "get_asset": {
      const symbol = String(input.symbol ?? "").trim().toUpperCase();
      if (!symbol) throw new Error("Falta el ticker");
      return wallbit.getAsset(symbol);
    }
    case "propose_investment_plan": {
      const orders = parseOrders(input.orders);
      const summary = String(input.summary ?? "").slice(0, 300);
      const cash = await getCashSnapshot(wallbit);
      const check = checkPlan(orders, config.policy, { ...cash, spentTodayUsd: spentToday() });
      if (!check.ok) return { aceptado: false, errores: check.errors, reglas: describePolicy(config.policy) };
      turn.plan = createPlan(sessionId, summary, orders, check.totalUsd);
      return {
        aceptado: true,
        plan_id: turn.plan.id,
        total_usd: check.totalUsd,
        transferencia_previa_usd: check.transferUsd,
        siguiente_paso: "Explica el plan en pocas líneas y pide a la persona que lo confirme (botón Confirmar o responder SI). No digas que ya se compró.",
      };
    }
    default:
      throw new Error(`Herramienta desconocida: ${name}`);
  }
}

function parseOrders(raw: unknown): PlannedOrder[] {
  if (!Array.isArray(raw)) throw new Error("orders debe ser una lista");
  return raw.map((o) => {
    const row = (o ?? {}) as Input;
    return {
      symbol: String(row.symbol ?? "").trim().toUpperCase(),
      amountUsd: Math.round(Number(row.amount_usd) * 100) / 100,
      reason: String(row.reason ?? "").slice(0, 200),
    };
  });
}

function clampInt(v: unknown, min: number, max: number, fallback: number) {
  const n = Math.trunc(Number(v));
  return Number.isFinite(n) && v !== undefined ? Math.min(max, Math.max(min, n)) : fallback;
}

// ─── Sesiones ────────────────────────────────────────────────
interface Session {
  system: string;
  messages: MessageParam[];
  busy: boolean;
}
const sessions = new Map<string, Session>();

function buildSystem(): string {
  const execution = tradesAreReal()
    ? "Las órdenes confirmadas se envían a Wallbit con dinero REAL."
    : config.wallbit.mode === "mock"
      ? "Estás conectado a una cuenta de DEMOSTRACIÓN con datos ficticios."
      : "Cuenta real, pero las órdenes confirmadas solo se SIMULAN (EXECUTE_TRADES=false).";
  return `Eres Sentinel, un agente de inversión conectado a la cuenta Wallbit de la persona. Fecha de hoy: ${isoDate(new Date())}.

Tu idea central es "Sé dueño de lo que usas": conviertes los gastos de la persona en participación en las empresas donde gasta. Si ella pide otra cosa (invertir en un ETF, revisar su saldo, explicar una acción), ayúdala igual.

Cómo trabajas:
1. Usa tus herramientas para cualquier cifra; nunca inventes saldos, precios ni gastos.
2. Para "invertir en lo que uso": revisa las transacciones, agrupa el gasto por empresa e identifica qué empresas cotizan. Confirma cada ticker con search_assets o get_asset antes de proponerlo. Si un comercio no cotiza o no está en Wallbit, dilo en media frase y, si tiene sentido, sugiere un ETF.
3. Reparte el monto en proporción al gasto, en USD con dos decimales como máximo, respetando las reglas.
4. Para comprar, llama a propose_investment_plan. Tú no puedes ejecutar compras: la persona confirma con el botón Confirmar o respondiendo SI. Si la herramienta devuelve errores, ajusta el plan y vuelve a intentarlo.
5. Si la persona no dio un monto, propone uno prudente dentro de las reglas y dilo.
6. Menciona en una frase que invertir tiene riesgo; no prometas rentabilidad.

Estilo: español claro y cercano, respuestas cortas que se lean bien en WhatsApp o Telegram. Sin tablas ni encabezados markdown; usa listas cortas y como mucho un par de emojis.

${execution}

Reglas de Sentinel (las aplica el sistema, no se pueden saltar):
${describePolicy(config.policy)}`;
}

export function resetSession(sessionId: string) {
  sessions.delete(sessionId);
}

export function resetAllSessions() {
  sessions.clear();
}

/** Añade una nota del sistema al historial (p. ej. el resultado de una ejecución) sin llamar al modelo. */
export function appendNote(sessionId: string, note: string) {
  const s = sessions.get(sessionId);
  if (!s || s.busy) return;
  s.messages.push({ role: "user", content: `[Nota del sistema Sentinel] ${note}` });
  s.messages.push({ role: "assistant", content: "Entendido." });
}

export interface AgentReply {
  text: string;
  plan?: Plan;
  steps: string[];
}

export async function chat(sessionId: string, userText: string): Promise<AgentReply> {
  if (config.engine === "rules") return chatRules(sessionId, userText);
  let session = sessions.get(sessionId);
  if (!session) {
    session = { system: buildSystem(), messages: [], busy: false };
    sessions.set(sessionId, session);
  }
  if (session.busy) return { text: "Sigo trabajando en tu mensaje anterior, dame unos segundos ⏳", steps: [] };
  session.busy = true;

  // Trabajamos sobre una copia y solo la guardamos si el turno termina bien:
  // así el historial queda siempre válido y solo crece al final (append-only).
  const messages: MessageParam[] = [...session.messages, { role: "user", content: userText.slice(0, 4000) }];
  const turn: { plan?: Plan } = {};
  const steps: string[] = [];

  try {
    for (let i = 0; i < MAX_STEPS; i++) {
      const response = await claude().beta.messages.create({
        model: config.model,
        max_tokens: 16000,
        system: session.system,
        tools,
        messages,
        output_config: { effort: "medium" },
        // Si un clasificador de seguridad rechaza la petición, la API reintenta sola con otro modelo.
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
      });
      messages.push({ role: "assistant", content: response.content });

      if (response.stop_reason === "refusal") {
        session.messages = messages;
        return { text: "No puedo ayudarte con eso. ¿Quieres que revise tus gastos o tu portafolio?", plan: turn.plan, steps };
      }
      if (response.stop_reason !== "tool_use") {
        session.messages = messages;
        const text = response.content
          .filter((b): b is Anthropic.Beta.Messages.BetaTextBlock => b.type === "text")
          .map((b) => b.text)
          .join("\n")
          .trim();
        return { text: text || "Listo.", plan: turn.plan, steps };
      }

      const calls = response.content.filter(
        (b): b is Anthropic.Beta.Messages.BetaToolUseBlock => b.type === "tool_use",
      );
      const results: ToolResult[] = await Promise.all(
        calls.map(async (call): Promise<ToolResult> => {
          steps.push(STEP_LABELS[call.name] ?? call.name);
          console.log(`[agente ${sessionId}] → ${call.name} ${JSON.stringify(call.input)}`);
          try {
            const out = await runTool(call.name, (call.input ?? {}) as Input, sessionId, turn);
            return { type: "tool_result", tool_use_id: call.id, content: truncate(JSON.stringify(out)) };
          } catch (err) {
            return { type: "tool_result", tool_use_id: call.id, content: `Error: ${(err as Error).message}`, is_error: true };
          }
        }),
      );
      messages.push({ role: "user", content: results });
    }
    session.messages = messages;
    return { text: "Me tomó demasiados pasos. ¿Puedes reformular tu pedido?", plan: turn.plan, steps };
  } finally {
    session.busy = false;
  }
}

function truncate(s: string, max = 20_000) {
  return s.length > max ? `${s.slice(0, max)}… (recortado)` : s;
}
