// Reglas de Sentinel. Se aplican en código (no las decide el modelo), al proponer y otra vez al ejecutar.
import type { Policy } from "../config.js";

export interface PlannedOrder {
  symbol: string;
  amountUsd: number;
  reason: string;
}

export interface PolicyContext {
  checkingUsd: number;
  investmentCashUsd?: number;
  spentTodayUsd: number;
}

export interface PolicyResult {
  ok: boolean;
  errors: string[];
  totalUsd: number;
  /** Dólares a mover de la cuenta corriente a inversión antes de comprar. */
  transferUsd: number;
}

const SYMBOL_RE = /^[A-Z0-9.^=+-]{1,12}$/;
const cents = (n: number) => Math.round(n * 100) / 100;

export function checkPlan(orders: PlannedOrder[], policy: Policy, ctx: PolicyContext): PolicyResult {
  const errors: string[] = [];
  if (orders.length === 0) errors.push("El plan no tiene órdenes.");
  if (orders.length > policy.maxOrdersPerPlan) errors.push(`Máximo ${policy.maxOrdersPerPlan} órdenes por plan.`);

  const seen = new Set<string>();
  for (const o of orders) {
    if (!SYMBOL_RE.test(o.symbol)) errors.push(`Ticker inválido: ${o.symbol}`);
    if (seen.has(o.symbol)) errors.push(`${o.symbol} aparece dos veces; combínalo en una sola orden.`);
    seen.add(o.symbol);
    if (!(o.amountUsd >= 1)) errors.push(`${o.symbol}: el monto mínimo por orden es 1 USD.`);
    if (o.amountUsd > policy.maxPerOrderUsd) errors.push(`${o.symbol}: supera el máximo por orden (${policy.maxPerOrderUsd} USD).`);
    if (policy.allowedSymbols.length > 0 && !policy.allowedSymbols.includes(o.symbol)) {
      errors.push(`${o.symbol} no está en la lista de tickers permitidos.`);
    }
  }

  const totalUsd = cents(orders.reduce((s, o) => s + o.amountUsd, 0));
  if (totalUsd > policy.maxPerPlanUsd) errors.push(`El total (${totalUsd} USD) supera el máximo por plan (${policy.maxPerPlanUsd} USD).`);
  if (ctx.spentTodayUsd + totalUsd > policy.maxDailyUsd) {
    errors.push(`Con este plan se superaría el límite diario (${policy.maxDailyUsd} USD; ya invertido hoy: ${ctx.spentTodayUsd} USD).`);
  }

  // La API exige mover al menos 1 USD; si el efectivo de inversión es desconocido, movemos el total.
  const investmentCash = ctx.investmentCashUsd ?? 0;
  let transferUsd = totalUsd > investmentCash ? Math.max(1, Math.ceil((totalUsd - investmentCash) * 100) / 100) : 0;
  transferUsd = cents(transferUsd);
  if (transferUsd > 0 && ctx.checkingUsd - transferUsd < policy.minCashReserveUsd) {
    errors.push(
      `Saldo insuficiente: hay ${ctx.checkingUsd} USD en la cuenta corriente y deben quedar al menos ${policy.minCashReserveUsd} USD de reserva.`,
    );
  }

  return { ok: errors.length === 0, errors, totalUsd, transferUsd };
}

export function describePolicy(policy: Policy): string {
  return [
    `- Máximo por orden: ${policy.maxPerOrderUsd} USD (mínimo 1 USD)`,
    `- Máximo por plan: ${policy.maxPerPlanUsd} USD y ${policy.maxOrdersPerPlan} órdenes`,
    `- Máximo invertido por día: ${policy.maxDailyUsd} USD`,
    `- Reserva mínima en la cuenta corriente: ${policy.minCashReserveUsd} USD`,
    `- Solo compras (BUY) a precio de mercado, por monto en USD`,
    policy.allowedSymbols.length ? `- Tickers permitidos: ${policy.allowedSymbols.join(", ")}` : `- Cualquier acción o ETF disponible en Wallbit`,
  ].join("\n");
}
