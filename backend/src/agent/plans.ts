// Planes de inversión pendientes. El modelo solo puede PROPONER; ejecutar exige que la persona confirme.
import { config, tradesAreReal } from "../config.js";
import { getCashSnapshot } from "../wallbit/normalize.js";
import { wallbit, WallbitUnknownOutcomeError, type TradeRequest } from "../wallbit/index.js";
import { checkPlan, type PlannedOrder } from "./policy.js";

export type PlanStatus = "pending" | "executing" | "executed" | "partial" | "failed" | "cancelled" | "expired";

export interface OrderResult {
  symbol: string;
  amountUsd: number;
  status: "ok" | "simulated" | "error" | "unknown";
  detail: string;
  shares?: number;
}

export interface Plan {
  id: string;
  sessionId: string;
  summary: string;
  orders: PlannedOrder[];
  totalUsd: number;
  status: PlanStatus;
  createdAt: string;
  real: boolean;
  transferUsd?: number;
  results?: OrderResult[];
  error?: string;
}

const PLAN_TTL_MS = 15 * 60_000;
const plans = new Map<string, Plan>();
const spentByDay = new Map<string, number>();

/** Borra planes y contadores (solo para reiniciar la cuenta de prueba). */
export function resetPlans() {
  plans.clear();
  spentByDay.clear();
}

const today = () => new Date().toISOString().slice(0, 10);
export const spentToday = () => spentByDay.get(today()) ?? 0;

function expire(plan: Plan) {
  if (plan.status === "pending" && Date.now() - Date.parse(plan.createdAt) > PLAN_TTL_MS) plan.status = "expired";
  return plan;
}

export function createPlan(sessionId: string, summary: string, orders: PlannedOrder[], totalUsd: number): Plan {
  // Un plan nuevo reemplaza al pendiente anterior de la misma sesión.
  for (const p of plans.values()) if (p.sessionId === sessionId && p.status === "pending") p.status = "cancelled";
  const plan: Plan = {
    id: crypto.randomUUID().slice(0, 8),
    sessionId,
    summary,
    orders,
    totalUsd,
    status: "pending",
    createdAt: new Date().toISOString(),
    real: tradesAreReal(),
  };
  plans.set(plan.id, plan);
  return plan;
}

export const getPlan = (id: string) => {
  const p = plans.get(id);
  return p ? expire(p) : undefined;
};

export const latestPendingPlan = (sessionId: string) =>
  [...plans.values()].reverse().map(expire).find((p) => p.sessionId === sessionId && p.status === "pending");

export const listPlans = (sessionId: string) =>
  [...plans.values()].filter((p) => p.sessionId === sessionId).map(expire).reverse();

export function cancelPlan(id: string, sessionId: string): Plan {
  const plan = getPlan(id);
  if (!plan || plan.sessionId !== sessionId) throw new Error("Plan no encontrado");
  if (plan.status !== "pending") throw new Error(`El plan ya está ${plan.status}`);
  plan.status = "cancelled";
  return plan;
}

/** Ejecuta un plan confirmado por la persona. Vuelve a comprobar saldo y reglas antes de tocar dinero. */
export async function executePlan(id: string, sessionId: string): Promise<Plan> {
  const plan = getPlan(id);
  if (!plan || plan.sessionId !== sessionId) throw new Error("Plan no encontrado");
  if (plan.status !== "pending") throw new Error(`El plan ya está ${plan.status}`);
  plan.status = "executing"; // bloquea dobles confirmaciones

  try {
    const real = tradesAreReal();
    plan.real = real;
    const cash = await getCashSnapshot(wallbit);
    const check = checkPlan(plan.orders, config.policy, { ...cash, spentTodayUsd: spentToday() });
    if (!check.ok) {
      plan.status = "failed";
      plan.error = check.errors.join(" ");
      return plan;
    }
    plan.transferUsd = check.transferUsd;

    if (wallbit.kind === "live" && !real) {
      // Cuenta real pero EXECUTE_TRADES=false: mostramos la petición exacta sin enviarla.
      plan.results = plan.orders.map((o) => ({
        symbol: o.symbol,
        amountUsd: o.amountUsd,
        status: "simulated",
        detail: `POST /api/public/v1/trades ${JSON.stringify(toTrade(o))}`,
      }));
      plan.status = "executed";
      return plan;
    }

    // Cuenta demo (mock) o cuenta real con EXECUTE_TRADES=true.
    await runOrders(plan, check.transferUsd);
    const ok = plan.results!.filter((r) => r.status === "ok").length;
    plan.status = ok === plan.orders.length ? "executed" : ok > 0 ? "partial" : "failed";
    return plan;
  } catch (err) {
    plan.status = "failed";
    plan.error = (err as Error).message;
    return plan;
  }
}

async function runOrders(plan: Plan, transferUsd: number) {
  if (transferUsd > 0) {
    await wallbit.internalOperation({ currency: "USD", from: "DEFAULT", to: "INVESTMENT", amount: transferUsd });
  }
  const results: OrderResult[] = [];
  // Secuencial: la API permite 10 órdenes/min y no documenta idempotencia, así que nunca reintentamos.
  for (const order of plan.orders) {
    try {
      const res = (await wallbit.createTrade(toTrade(order))) as { data?: { status?: string; shares?: number } };
      results.push({
        symbol: order.symbol,
        amountUsd: order.amountUsd,
        status: "ok",
        detail: `Orden ${res?.data?.status ?? "enviada"} (REQUESTED = recibida, aún no ejecutada)`,
        shares: res?.data?.shares,
      });
      spentByDay.set(today(), Math.round((spentToday() + order.amountUsd) * 100) / 100);
    } catch (err) {
      results.push({
        symbol: order.symbol,
        amountUsd: order.amountUsd,
        status: err instanceof WallbitUnknownOutcomeError ? "unknown" : "error",
        detail: (err as Error).message,
      });
    }
  }
  plan.results = results;
}

const toTrade = (o: PlannedOrder): TradeRequest => ({
  symbol: o.symbol,
  direction: "BUY",
  currency: "USD",
  order_type: "MARKET",
  amount: o.amountUsd,
});
