// Lectura tolerante de las respuestas de Wallbit: la documentación pública no fija
// todos los nombres de campo, así que probamos varios y nunca inventamos valores.
import type { WallbitApi } from "./types.js";

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const toNum = (v: unknown): number | undefined => {
  const n = typeof v === "string" ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) ? n : undefined;
};
const firstString = (o: Obj, keys: string[]): string | undefined => {
  for (const k of keys) {
    const v = o[k];
    if (typeof v === "string" && v.trim()) return v.trim();
    if (isObj(v) && typeof v.name === "string" && v.name.trim()) return v.name.trim();
  }
  return undefined;
};
const firstNum = (o: Obj, keys: string[]) => {
  for (const k of keys) {
    const n = toNum(o[k]);
    if (n !== undefined) return n;
  }
  return undefined;
};

// ─── Portafolio ──────────────────────────────────────────────
export interface Position {
  symbol: string;
  shares: number;
}
export interface Portfolio {
  cashUsd?: number;
  positions: Position[];
}

export function normalizePortfolio(raw: unknown): Portfolio {
  const data = isObj(raw) && "data" in raw ? raw.data : raw;
  const positions: Position[] = [];
  let cashUsd: number | undefined;

  const readRows = (rows: unknown[]) => {
    for (const row of rows) {
      if (!isObj(row)) continue;
      const symbol = firstString(row, ["symbol", "ticker", "asset_symbol", "asset"]);
      const shares = firstNum(row, ["shares", "quantity", "qty", "balance", "amount"]);
      if (symbol && shares !== undefined) {
        if (symbol.toUpperCase() === "USD") cashUsd = shares;
        else positions.push({ symbol: symbol.toUpperCase(), shares });
      }
    }
  };

  if (Array.isArray(data)) readRows(data);
  else if (isObj(data)) {
    cashUsd = firstNum(data, ["usd_balance", "available_usd", "cash", "usd", "balance", "available"]);
    for (const key of ["assets", "positions", "stocks", "holdings", "data"]) {
      if (Array.isArray(data[key])) readRows(data[key] as unknown[]);
    }
  }
  return { cashUsd, positions };
}

// ─── Transacciones ───────────────────────────────────────────
export interface NormalizedTx {
  merchant: string;
  amount: number; // siempre positivo
  currency: string;
  type: string;
  date: string;
  outgoing: boolean;
}

export function extractTxRows(raw: unknown): unknown[] {
  if (!isObj(raw)) return Array.isArray(raw) ? raw : [];
  const data = raw.data;
  if (Array.isArray(data)) return data;
  if (isObj(data) && Array.isArray(data.data)) return data.data;
  return [];
}

const INCOMING = /DEPOSIT|INCOME|REFUND|CASHBACK|RECEIVED|TOP_?UP|TRADE|INVEST|INTERNAL|DIVIDEND|SELL|CONVERSION/i;
const OUTGOING = /CARD|PAYMENT|PURCHASE|SPEND|DEBIT|CHARGE|WITHDRAW/i;

export function normalizeTx(row: unknown): NormalizedTx | undefined {
  if (!isObj(row)) return undefined;
  const rawAmount = firstNum(row, ["amount", "source_amount", "dest_amount", "value", "total"]);
  if (rawAmount === undefined) return undefined;
  const type = firstString(row, ["type", "transaction_type", "category", "kind"]) ?? "";
  const merchant =
    firstString(row, ["merchant_name", "merchant", "description", "concept", "title", "name", "details", "reference"]) ??
    "Sin descripción";
  const currencyField = row.currency ?? row.source_currency;
  const currency =
    typeof currencyField === "string" ? currencyField : isObj(currencyField) && typeof currencyField.code === "string" ? currencyField.code : "USD";
  const outgoing = rawAmount < 0 || (OUTGOING.test(type) && !INCOMING.test(type));
  return {
    merchant,
    amount: Math.abs(rawAmount),
    currency,
    type,
    date: firstString(row, ["created_at", "date", "updated_at"]) ?? "",
    outgoing,
  };
}

// ─── Marcas → empresas que cotizan ───────────────────────────
// Pista para la interfaz; el agente verifica cada ticker con la API antes de proponerlo.
const BRANDS: Array<[RegExp, string, string]> = [
  [/uber/i, "Uber", "UBER"],
  [/netflix/i, "Netflix", "NFLX"],
  [/spotify/i, "Spotify", "SPOT"],
  [/amazon|amzn|prime video/i, "Amazon", "AMZN"],
  [/apple|itunes|icloud|app store/i, "Apple", "AAPL"],
  [/google|youtube|gsuite/i, "Alphabet (Google)", "GOOGL"],
  [/microsoft|xbox|office 365|msft/i, "Microsoft", "MSFT"],
  [/mcdonald/i, "McDonald's", "MCD"],
  [/starbucks/i, "Starbucks", "SBUX"],
  [/mercado ?libre|mercadopago|mercado pago/i, "MercadoLibre", "MELI"],
  [/airbnb/i, "Airbnb", "ABNB"],
  [/facebook|instagram|meta|whatsapp/i, "Meta", "META"],
  [/disney/i, "Disney", "DIS"],
  [/walmart/i, "Walmart", "WMT"],
  [/costco/i, "Costco", "COST"],
  [/nike/i, "Nike", "NKE"],
  [/coca[- ]?cola/i, "Coca-Cola", "KO"],
  [/pepsi/i, "PepsiCo", "PEP"],
  [/paypal/i, "PayPal", "PYPL"],
  [/booking\.com/i, "Booking", "BKNG"],
  [/tesla/i, "Tesla", "TSLA"],
  [/nvidia/i, "NVIDIA", "NVDA"],
  [/shopify/i, "Shopify", "SHOP"],
  [/chatgpt|openai/i, "OpenAI (no cotiza)", ""],
  [/claude|anthropic/i, "Anthropic (no cotiza)", ""],
];

export function matchBrand(merchant: string): { brand: string; symbol?: string } {
  for (const [re, brand, symbol] of BRANDS) if (re.test(merchant)) return { brand, symbol: symbol || undefined };
  return { brand: merchant.replace(/\s*[#*].*$/, "").trim() || merchant };
}

export interface SpendingGroup {
  brand: string;
  symbol?: string;
  total: number;
  count: number;
}

export function groupSpending(txs: NormalizedTx[]): SpendingGroup[] {
  const groups = new Map<string, SpendingGroup>();
  for (const t of txs) {
    if (!t.outgoing || t.currency.toUpperCase() !== "USD") continue;
    const { brand, symbol } = matchBrand(t.merchant);
    const g = groups.get(brand) ?? { brand, symbol, total: 0, count: 0 };
    g.total = Math.round((g.total + t.amount) * 100) / 100;
    g.count += 1;
    groups.set(brand, g);
  }
  return [...groups.values()].sort((a, b) => b.total - a.total);
}

// ─── Resumen para la web ─────────────────────────────────────
export const isoDate = (d: Date) => d.toISOString().slice(0, 10);

export async function buildOverview(api: WallbitApi, days = 30) {
  const from = isoDate(new Date(Date.now() - days * 86_400_000));
  const [checking, portfolio, tx] = await Promise.allSettled([
    api.checkingBalance(),
    api.stocksPortfolio(),
    api.transactions({ from_date: from, limit: 50 }),
  ]);
  const errors = [checking, portfolio, tx]
    .filter((r): r is PromiseRejectedResult => r.status === "rejected")
    .map((r) => (r.reason as Error).message);

  const txs = tx.status === "fulfilled" ? extractTxRows(tx.value).map(normalizeTx).filter((t): t is NormalizedTx => !!t) : [];
  return {
    checking: checking.status === "fulfilled" ? checking.value : [],
    portfolio: portfolio.status === "fulfilled" ? normalizePortfolio(portfolio.value) : { positions: [] },
    spending: groupSpending(txs),
    periodDays: days,
    errors,
  };
}

export async function getCashSnapshot(api: WallbitApi) {
  const [checking, portfolio] = await Promise.all([api.checkingBalance(), api.stocksPortfolio()]);
  const checkingUsd = checking.find((b) => b.currency.toUpperCase() === "USD")?.balance ?? 0;
  const p = normalizePortfolio(portfolio);
  return { checkingUsd, investmentCashUsd: p.cashUsd, portfolio: p };
}
