// Lógica compartida por los canales de chat (Telegram y WhatsApp): mensajes de texto plano,
// confirmación con "SI" / "NO" y formato del plan.
import { appendNote, chat, resetSession } from "../agent/agent.js";
import { cancelPlan, executePlan, latestPendingPlan, type Plan } from "../agent/plans.js";

const YES = /^(si|sí|s|yes|ok|dale|confirmo|confirmar|confirma)[.!]*$/i;
const NO = /^(no|n|cancelar|cancela|cancel)[.!]*$/i;

export interface ChannelReply {
  text: string;
  plan?: Plan; // plan pendiente: el canal puede mostrar botones
}

export async function handleChatMessage(sessionId: string, raw: string): Promise<ChannelReply> {
  const text = raw.trim();
  if (!text) return { text: "Escríbeme qué quieres hacer, por ejemplo: «invierte 10 dólares en lo que más uso»." };

  if (/^\/?(reset|reiniciar)$/i.test(text)) {
    resetSession(sessionId);
    return { text: "Conversación reiniciada ✅" };
  }
  if (/^\/?(start|ayuda|help)$/i.test(text)) return { text: WELCOME };

  const pending = latestPendingPlan(sessionId);
  if (pending && YES.test(text)) return { text: await confirmPlan(pending.id, sessionId) };
  if (pending && NO.test(text)) return { text: cancelPlanText(pending.id, sessionId) };

  const reply = await chat(sessionId, text);
  const plan = reply.plan?.status === "pending" ? reply.plan : undefined;
  return {
    text: plan ? `${reply.text}\n\n${formatPlan(plan)}\n\nResponde *SI* para confirmar o *NO* para cancelar.` : reply.text,
    plan,
  };
}

export async function confirmPlan(planId: string, sessionId: string): Promise<string> {
  try {
    const plan = await executePlan(planId, sessionId);
    const text = formatResult(plan);
    appendNote(sessionId, `La persona confirmó el plan ${plan.id}. Resultado: ${text}`);
    return text;
  } catch (err) {
    return `No pude ejecutar el plan: ${(err as Error).message}`;
  }
}

export function cancelPlanText(planId: string, sessionId: string): string {
  try {
    cancelPlan(planId, sessionId);
    appendNote(sessionId, `La persona canceló el plan ${planId}.`);
    return "Plan cancelado. No se compró nada 👍";
  } catch (err) {
    return (err as Error).message;
  }
}

export function formatPlan(plan: Plan): string {
  const lines = plan.orders.map((o) => `• ${o.symbol}: $${o.amountUsd.toFixed(2)} — ${o.reason}`);
  const mode = plan.real ? "💵 Dinero real" : "🧪 Simulación";
  return `📋 *Plan ${plan.id}* (${mode})\n${lines.join("\n")}\nTotal: *$${plan.totalUsd.toFixed(2)}*`;
}

export function formatResult(plan: Plan): string {
  if (plan.status === "failed" && !plan.results) return `❌ No se ejecutó el plan: ${plan.error ?? "error desconocido"}`;
  const icon = { ok: "✅", simulated: "🧪", error: "❌", unknown: "⚠️" } as const;
  const lines = (plan.results ?? []).map(
    (r) =>
      `${icon[r.status]} ${r.symbol} $${r.amountUsd.toFixed(2)}${r.shares ? ` (≈${r.shares} acciones)` : ""}${r.status === "ok" ? "" : ` — ${r.detail}`}`,
  );
  const transfer = plan.transferUsd ? `Moví $${plan.transferUsd.toFixed(2)} de tu cuenta corriente a inversión.\n` : "";
  const header =
    plan.status === "executed"
      ? plan.real
        ? "🚀 ¡Listo! Órdenes enviadas a Wallbit:"
        : "🧪 Plan ejecutado en modo simulación:"
      : plan.status === "partial"
        ? "⚠️ Se ejecutó solo una parte del plan:"
        : "❌ El plan falló:";
  const note = plan.results?.some((r) => r.status === "unknown")
    ? "\nAlgunas órdenes no tuvieron respuesta: revisa la app de Wallbit antes de reintentar."
    : "";
  return `${header}\n${transfer}${lines.join("\n")}${note}`;
}

export const WELCOME = `Hola, soy *Sentinel* 🛡️, tu agente de inversión en Wallbit.

Convierto tus gastos en acciones de las empresas que usas. Prueba:
• «¿En qué gasté este mes?»
• «Invierte 10 dólares en lo que más uso»
• «¿Cuánto tengo en mi portafolio?»

Nunca compro sin tu confirmación. Escribe /reset para empezar de nuevo.`;
