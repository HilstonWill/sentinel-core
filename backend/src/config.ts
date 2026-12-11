import "dotenv/config";

const str = (name: string, fallback = ""): string => (process.env[name] ?? fallback).trim();
const num = (name: string, fallback: number): number => {
  const raw = process.env[name];
  const value = raw === undefined || raw.trim() === "" ? fallback : Number(raw);
  if (!Number.isFinite(value)) throw new Error(`${name} debe ser un número`);
  return value;
};
const bool = (name: string, fallback: boolean): boolean => {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === "") return fallback;
  return ["1", "true", "yes", "si", "sí"].includes(raw.trim().toLowerCase());
};
const list = (name: string): string[] =>
  str(name)
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

const wallbitApiKey = str("WALLBIT_API_KEY");
const mode = str("WALLBIT_MODE", "mock").toLowerCase() === "live" ? "live" : "mock";

if (mode === "live" && !wallbitApiKey) {
  throw new Error("WALLBIT_MODE=live requiere WALLBIT_API_KEY en backend/.env");
}

export const config = {
  port: num("PORT", 3001),
  host: str("HOST", "127.0.0.1"),
  appToken: str("APP_TOKEN"),
  model: str("CLAUDE_MODEL", "claude-opus-5-5"),
  // "rules" = motor propio sin IA externa (por defecto). "claude" = usa Claude si hay ANTHROPIC_API_KEY.
  engine: (str("AGENT_ENGINE", process.env.ANTHROPIC_API_KEY ? "claude" : "rules").toLowerCase() === "claude"
    ? "claude"
    : "rules") as "claude" | "rules",
  wallbit: {
    mode: mode as "live" | "mock",
    apiKey: wallbitApiKey,
    executeTrades: bool("EXECUTE_TRADES", false),
  },
  policy: {
    maxPerOrderUsd: num("MAX_PER_ORDER_USD", 10),
    maxPerPlanUsd: num("MAX_PER_PLAN_USD", 25),
    maxDailyUsd: num("MAX_DAILY_USD", 50),
    minCashReserveUsd: num("MIN_CASH_RESERVE_USD", 20),
    maxOrdersPerPlan: num("MAX_ORDERS_PER_PLAN", 5),
    allowedSymbols: list("ALLOWED_SYMBOLS").map((s) => s.toUpperCase()),
  },
  telegram: {
    token: str("TELEGRAM_BOT_TOKEN"),
    allowedChatIds: list("TELEGRAM_ALLOWED_CHAT_IDS"),
  },
  whatsapp: {
    accountSid: str("TWILIO_ACCOUNT_SID"),
    authToken: str("TWILIO_AUTH_TOKEN"),
    from: str("TWILIO_WHATSAPP_FROM"),
    allowedNumbers: list("WHATSAPP_ALLOWED_NUMBERS"),
    publicUrl: str("PUBLIC_URL").replace(/\/+$/, ""),
  },
};

export type Policy = typeof config.policy;

/** Las órdenes llegan de verdad a Wallbit solo con modo live + EXECUTE_TRADES=true. */
export const tradesAreReal = () => config.wallbit.mode === "live" && config.wallbit.executeTrades;
