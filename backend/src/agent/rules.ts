// Motor de reglas: el agente Sentinel sin modelos de IA externos.
// Entiende pedidos en español con patrones, consulta Wallbit y arma planes que la persona confirma.
import { config } from "../config.js";
import { wallbit, WallbitError } from "../wallbit/index.js";
import {
  extractTxRows,
  getCashSnapshot,
  groupSpending,
  isoDate,
  matchBrand,
  normalizeTx,
  type NormalizedTx,
  type SpendingGroup,
} from "../wallbit/normalize.js";
import { createPlan, spentToday, type Plan } from "./plans.js";
import { checkPlan, describePolicy, type PlannedOrder } from "./policy.js";

export interface RulesReply {
  text: string;
  plan?: Plan;
  steps: string[];
}

const usd = (n: number) => `$${n.toFixed(2)}`;
const floor2 = (n: number) => Math.floor(n * 100 + 1e-6) / 100;

/** Minúsculas y sin tildes, para comparar con patrones simples. */
const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .trim();

// Nombres comunes de índices y ETFs.
const INDEX_ALIASES: Array<[RegExp, string]> = [
  [/s\s*&\s*p|sp\s*500|s&p500|standard/, "VOO"],
  [/nasdaq/, "QQQ"],
];

// ─── Intenciones ─────────────────────────────────────────────
const RE = {
  invest: /\b(invierte|invertir|inviert[ae]|compra|comprar|compre|pon|poner|mete|meter|quiero)\b/,
  usage: /(lo que (mas )?(uso|consumo|gasto|pago)|mis gastos|donde (mas )?gasto|en lo que gasto|empresas que (uso|pago)|due[nñ]o de lo que uso)/,
  spending: /(en que gast|mis gastos|cuanto gast|gastos|consum)/,
  balance: /(saldo|cuanto tengo|portafolio|portfolio|mis acciones|balance|cartera|posiciones)/,
  info: /(que es|info(rmacion)? (de|sobre)|precio de|cuanto (vale|cuesta)|hablame de)/,
  rules: /(reglas|limites|seguridad)/,
};

function parseAmount(text: string): number | undefined {
  // Quitamos nombres de índices con números ("S&P 500", "Nasdaq 100") para no leerlos como montos.
  const clean = norm(text).replace(/s\s*&\s*p\s*500|sp\s*500|nasdaq\s*-?\s*100/g, " ");
  const m = clean.match(/(?:\$|usd\s*)?\s*(\d+(?:[.,]\d{1,2})?)\s*(?:\$|usd|dolares?|dolar|bucks)?/);
  if (!m) return undefined;
  const n = Number(m[1].replace(",", "."));
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

/** Tickers o marcas mencionadas explícitamente: "compra 5 de UBER", "invierte en netflix y el S&P 500". */
async function parseTargets(raw: string): Promise<string[]> {
  const found = new Set<string>();
  const n = norm(raw);
  for (const [re, symbol] of INDEX_ALIASES) if (re.test(n)) found.add(symbol);
  // Marcas conocidas por nombre (uber, netflix, amazon…).
  for (const word of n.split(/[^a-z0-9.&]+/).filter((w) => w.length >= 3)) {
    const { symbol } = matchBrand(word);
    if (symbol) found.add(symbol);
  }
  // Tickers escritos en mayúsculas (AAPL, VOO, BRK.B).
  for (const t of raw.match(/\b[A-Z]{2,5}(?:\.[A-Z])?\b/g) ?? []) {
    if (["USD", "SI", "NO", "ETF", "OK"].includes(t)) continue;
    if (await assetExists(t)) found.add(t);
  }
  return [...found];
}

async function assetExists(symbol: string): Promise<boolean> {
  try {
    await wallbit.getAsset(symbol);
    return true;
  } catch (err) {
    if (err instanceof WallbitError && err.status === 404) return false;
    throw err;
  }
}

async function recentSpending(days = 30): Promise<SpendingGroup[]> {
  const raw = await wallbit.transactions({ from_date: isoDate(new Date(Date.now() - days * 86_400_000)), limit: 50 });
  const txs = extractTxRows(raw)
    .map(normalizeTx)
    .filter((t): t is NormalizedTx => !!t);
  return groupSpending(txs);
}

// ─── Reparto del monto ───────────────────────────────────────
/** Reparte `amount` en proporción a los pesos, respetando máximo por orden y mínimo de 1 USD. */
function allocate(items: Array<{ symbol: string; weight: number; reason: string }>, amount: number): PlannedOrder[] {
  const { maxPerOrderUsd } = config.policy;
  let pool = items.filter((i) => i.weight > 0);
  for (;;) {
    const total = Math.min(amount, maxPerOrderUsd * pool.length);
    const W = pool.reduce((s, i) => s + i.weight, 0);
    let orders = pool.map((i) => ({ symbol: i.symbol, reason: i.reason, amountUsd: Math.min(maxPerOrderUsd, floor2((total * i.weight) / W)) }));
    // Si alguna queda por debajo de 1 USD, la quitamos y repartimos de nuevo.
    const tooSmall = orders.filter((o) => o.amountUsd < 1);
    if (tooSmall.length && pool.length > 1) {
      pool = pool.filter((i) => !tooSmall.some((o) => o.symbol === i.symbol));
      continue;
    }
    // Los centavos sobrantes van a la primera orden que tenga espacio.
    let rest = floor2(total - orders.reduce((s, o) => s + o.amountUsd, 0));
    orders = orders.map((o) => {
      const add = Math.min(rest, floor2(maxPerOrderUsd - o.amountUsd));
      rest = floor2(rest - add);
      return { ...o, amountUsd: floor2(o.amountUsd + add) };
    });
    return orders.filter((o) => o.amountUsd >= 1);
  }
}

// ─── Respuestas ──────────────────────────────────────────────
async function replyBalance(steps: string[]): Promise<string> {
  steps.push("Revisando tu saldo");
  const cash = await getCashSnapshot(wallbit);
  const positions = cash.portfolio.positions;
  const lines = [
    `💵 Cuenta corriente: *${usd(cash.checkingUsd)}*`,
    `📈 Efectivo para invertir: *${cash.investmentCashUsd === undefined ? "—" : usd(cash.investmentCashUsd)}*`,
  ];
  if (positions.length) lines.push(`Tus acciones: ${positions.map((p) => `${p.symbol} (${Number(p.shares.toFixed(6))})`).join(", ")}`);
  else lines.push("Todavía no tienes acciones. ¿Empezamos con «invierte 10 dólares en lo que más uso»?");
  return lines.join("\n");
}

async function replySpending(steps: string[]): Promise<string> {
  steps.push("Analizando tus gastos");
  const groups = await recentSpending();
  if (!groups.length) return "No encontré gastos en los últimos 30 días.";
  const total = groups.reduce((s, g) => s + g.total, 0);
  const top = groups.slice(0, 6).map((g) => `• ${g.brand}: ${usd(g.total)}${g.symbol ? ` → ${g.symbol}` : ""}`);
  const listed = groups.filter((g) => g.symbol);
  const listedTotal = listed.reduce((s, g) => s + g.total, 0);
  return [
    `En los últimos 30 días gastaste *${usd(total)}*. Donde más:`,
    ...top,
    "",
    listed.length
      ? `${usd(listedTotal)} fueron a empresas que cotizan en bolsa. ¿Quieres ser dueño de una parte? Escribe «invierte 10 dólares en lo que más uso».`
      : "Ninguno de esos comercios cotiza en bolsa todavía.",
  ].join("\n");
}

async function replyInfo(raw: string, steps: string[]): Promise<string> {
  const targets = await parseTargets(raw);
  if (!targets.length) return "¿De qué empresa? Por ejemplo: «¿qué es UBER?» o «precio de Netflix».";
  steps.push("Consultando la ficha de la acción");
  const res = (await wallbit.getAsset(targets[0])) as { data?: Record<string, unknown> };
  const a = res?.data ?? {};
  const price = Number(a.price);
  return [
    `*${a.name ?? targets[0]}* (${targets[0]})`,
    Number.isFinite(price) ? `Precio: ${usd(price)}` : "",
    a.sector ? `Sector: ${a.sector}` : "",
    typeof a.description === "string" ? a.description.slice(0, 280) : "",
  ]
    .filter(Boolean)
    .join("\n");
}

async function replyInvest(sessionId: string, raw: string, steps: string[]): Promise<RulesReply> {
  const n = norm(raw);
  const { maxPerPlanUsd } = config.policy;
  const asked = parseAmount(raw);
  let amount = asked ?? Math.min(10, maxPerPlanUsd);
  const notes: string[] = [];
  if (amount > maxPerPlanUsd) {
    notes.push(`Ajusté el monto a ${usd(maxPerPlanUsd)}, el máximo por plan de tus reglas.`);
    amount = maxPerPlanUsd;
  }
  if (!asked) notes.push(`No indicaste un monto, así que propongo ${usd(amount)}.`);

  let items: Array<{ symbol: string; weight: number; reason: string }>;
  let summary: string;

  const explicit = RE.usage.test(n) ? [] : await parseTargets(raw);
  if (explicit.length) {
    steps.push("Buscando empresas en Wallbit");
    items = explicit.map((symbol) => ({ symbol, weight: 1, reason: "elegida por ti" }));
    summary = `Compra de ${explicit.join(", ")}`;
  } else {
    // "Sé dueño de lo que usas": en proporción a lo que gastaste en cada empresa.
    steps.push("Analizando tus gastos");
    const groups = (await recentSpending()).filter((g) => g.symbol);
    if (!groups.length) {
      return { text: "No encontré gastos en empresas que coticen en bolsa. Prueba con una empresa concreta: «invierte 5 dólares en VOO».", steps };
    }
    steps.push("Buscando empresas en Wallbit");
    const verified: SpendingGroup[] = [];
    for (const g of groups) {
      if (verified.length >= config.policy.maxOrdersPerPlan) break;
      if (await assetExists(g.symbol!)) verified.push(g);
      else notes.push(`${g.brand} (${g.symbol}) no está disponible en Wallbit.`);
    }
    items = verified.map((g) => ({
      symbol: g.symbol!,
      weight: g.total,
      reason: `gastaste ${usd(g.total)} en ${g.brand} (${g.count} ${g.count === 1 ? "compra" : "compras"})`,
    }));
    summary = "Sé dueño de lo que usas: acciones de las empresas donde más gastas";
  }

  steps.push("Armando el plan de inversión");
  const orders = allocate(items.slice(0, config.policy.maxOrdersPerPlan), amount);
  const cash = await getCashSnapshot(wallbit);
  const check = checkPlan(orders, config.policy, { ...cash, spentTodayUsd: spentToday() });
  if (!check.ok) {
    return { text: `No puedo armar ese plan:\n${check.errors.map((e) => `• ${e}`).join("\n")}`, steps };
  }
  const plan = createPlan(sessionId, summary, orders, check.totalUsd);
  const intro = explicit.length
    ? "Este es el plan que te propongo:"
    : "Revisé tus gastos de los últimos 30 días. Te propongo repartir el monto según lo que le pagas a cada empresa:";
  const text = [intro, ...notes.map((x) => `ℹ️ ${x}`), "Recuerda que invertir tiene riesgo: el valor de las acciones puede bajar."].join("\n");
  return { text, plan, steps };
}

const HELP = `Soy *Sentinel* 🛡️, tu agente de inversión en Wallbit. Puedo:
• Mostrarte en qué gastas: «¿en qué gasté este mes?»
• Convertir tus gastos en acciones: «invierte 10 dólares en lo que más uso»
• Comprar algo concreto: «pon 5 dólares en el S&P 500» o «compra 3 dólares de UBER»
• Revisar tu cuenta: «¿cuánto tengo?»
• Contarte de una empresa: «¿qué es NFLX?»

Nunca compro sin tu confirmación.`;

export async function chatRules(sessionId: string, raw: string): Promise<RulesReply> {
  const steps: string[] = [];
  const n = norm(raw);
  try {
    if (RE.invest.test(n) && (parseAmount(raw) !== undefined || RE.usage.test(n) || (await parseTargets(raw)).length)) {
      return await replyInvest(sessionId, raw, steps);
    }
    if (RE.rules.test(n)) return { text: `Mis reglas de seguridad:\n${describePolicy(config.policy)}`, steps };
    if (RE.info.test(n)) return { text: await replyInfo(raw, steps), steps };
    if (RE.spending.test(n)) return { text: await replySpending(steps), steps };
    if (RE.balance.test(n)) return { text: await replyBalance(steps), steps };
    return { text: HELP, steps };
  } catch (err) {
    const msg = err instanceof WallbitError ? `Wallbit respondió: ${err.message}` : (err as Error).message;
    return { text: `No pude completar tu pedido. ${msg}`, steps };
  }
}
