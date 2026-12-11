import crypto from "node:crypto";
import express, { type NextFunction, type Request, type Response } from "express";
import { appendNote, chat, resetAllSessions, resetSession } from "./agent/agent.js";
import { cancelPlan, executePlan, getPlan, listPlans, resetPlans } from "./agent/plans.js";
import { describePolicy } from "./agent/policy.js";
import { formatResult } from "./channels/conversation.js";
import { startTelegram } from "./channels/telegram.js";
import { whatsappEnabled, whatsappRouter } from "./channels/whatsapp.js";
import { config, tradesAreReal } from "./config.js";
import { wallbit, WallbitError } from "./wallbit/index.js";
import { MockWallbit } from "./wallbit/mock.js";
import { buildOverview } from "./wallbit/normalize.js";

const app = express();
app.disable("x-powered-by");

// Para el health check de Render (sin token, sin datos).
app.get("/healthz", (_req, res) => void res.json({ ok: true }));

// WhatsApp va antes del token: Twilio se autentica con su firma.
if (whatsappEnabled()) app.use(whatsappRouter());

// ─── API para el frontend ────────────────────────────────────
const api = express.Router();
api.use(express.json({ limit: "32kb" }));

api.use((req: Request, res: Response, next: NextFunction) => {
  if (!config.appToken) return next();
  const given = Buffer.from(req.header("authorization")?.replace(/^Bearer\s+/i, "") ?? "");
  const expected = Buffer.from(config.appToken);
  if (given.length === expected.length && crypto.timingSafeEqual(given, expected)) return next();
  res.status(401).json({ error: "Token inválido" });
});

// El frontend manda un id aleatorio; el prefijo "web:" impide tocar sesiones de Telegram o WhatsApp.
const webSession = (req: Request) => {
  const id = String(req.header("x-session-id") ?? "");
  if (!/^[a-zA-Z0-9-]{8,64}$/.test(id)) throw new HttpError(400, "Falta x-session-id");
  return `web:${id}`;
};

class HttpError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

const wrap =
  (fn: (req: Request, res: Response) => Promise<unknown>) => (req: Request, res: Response, next: NextFunction) =>
    fn(req, res).catch(next);

api.get(
  "/status",
  wrap(async (_req, res) => {
    res.json({
      mode: config.wallbit.mode,
      realTrades: tradesAreReal(),
      engine: config.engine,
      model: config.engine === "claude" ? config.model : null,
      policy: config.policy,
      policyText: describePolicy(config.policy),
      channels: { web: true, telegram: Boolean(config.telegram.token), whatsapp: whatsappEnabled() },
    });
  }),
);

api.get(
  "/overview",
  wrap(async (req, res) => {
    const days = Math.min(365, Math.max(1, Number(req.query.days) || 30));
    res.json(await buildOverview(wallbit, days));
  }),
);

api.post(
  "/chat",
  wrap(async (req, res) => {
    const sessionId = webSession(req);
    const message = String(req.body?.message ?? "").trim();
    if (!message) throw new HttpError(400, "Mensaje vacío");
    const reply = await chat(sessionId, message);
    res.json({ text: reply.text, steps: reply.steps, plan: reply.plan?.status === "pending" ? reply.plan : null });
  }),
);

api.post(
  "/reset",
  wrap(async (req, res) => {
    resetSession(webSession(req));
    res.json({ ok: true });
  }),
);

// Reinicia la cuenta de prueba. Nunca disponible con una cuenta real.
api.post(
  "/demo/reset",
  wrap(async (_req, res) => {
    if (!(wallbit instanceof MockWallbit)) throw new HttpError(403, "Solo disponible con datos de prueba");
    wallbit.reset();
    resetPlans();
    resetAllSessions();
    res.json({ ok: true });
  }),
);

api.get(
  "/plans",
  wrap(async (req, res) => {
    res.json(listPlans(webSession(req)));
  }),
);

api.post(
  "/plans/:id/confirm",
  wrap(async (req, res) => {
    const sessionId = webSession(req);
    const plan = await executePlan(String(req.params.id), sessionId);
    const text = formatResult(plan);
    appendNote(sessionId, `La persona confirmó el plan ${plan.id}. Resultado: ${text}`);
    res.json({ plan, text });
  }),
);

api.post(
  "/plans/:id/cancel",
  wrap(async (req, res) => {
    const sessionId = webSession(req);
    const plan = cancelPlan(String(req.params.id), sessionId);
    appendNote(sessionId, `La persona canceló el plan ${plan.id}.`);
    res.json({ plan });
  }),
);

api.get(
  "/plans/:id",
  wrap(async (req, res) => {
    const plan = getPlan(String(req.params.id));
    if (!plan || plan.sessionId !== webSession(req)) throw new HttpError(404, "Plan no encontrado");
    res.json(plan);
  }),
);

app.use("/api", api);

app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof HttpError) return void res.status(err.status).json({ error: err.message });
  if (err instanceof WallbitError) return void res.status(502).json({ error: `Wallbit: ${err.message}` });
  const message = (err as Error)?.message ?? "Error interno";
  console.error("[api]", err);
  const status = /no encontrado/i.test(message) ? 404 : /ya está/i.test(message) ? 409 : 500;
  res.status(status).json({ error: message });
});

app.listen(config.port, config.host, () => {
  const mode = config.wallbit.mode === "mock" ? "DEMO (datos ficticios)" : tradesAreReal() ? "REAL ⚠️ dinero real" : "REAL, órdenes simuladas";
  console.log(`\n🛡️  Sentinel backend en http://${config.host}:${config.port}`);
  console.log(`   Wallbit: ${mode} · Agente: ${config.engine === "claude" ? `Claude (${config.model})` : "motor de reglas (sin IA externa)"}`);
  console.log(`   Telegram: ${startTelegram() ? "activo" : "desactivado"} · WhatsApp: ${whatsappEnabled() ? "activo" : "desactivado"}\n`);
});
