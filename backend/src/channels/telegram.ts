// Bot de Telegram por long polling: no necesita URL pública.
import { config } from "../config.js";
import { cancelPlanText, confirmPlan, handleChatMessage } from "./conversation.js";

const api = (method: string) => `https://api.telegram.org/bot${config.telegram.token}/${method}`;

async function call(method: string, body: Record<string, unknown>) {
  const res = await fetch(api(method), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(60_000),
  });
  const json = (await res.json()) as { ok: boolean; result?: unknown; description?: string };
  if (!json.ok) throw new Error(`Telegram ${method}: ${json.description}`);
  return json.result;
}

async function send(chatId: number, text: string, planId?: string) {
  const reply_markup = planId
    ? {
        inline_keyboard: [
          [
            { text: "✅ Confirmar", callback_data: `confirm:${planId}` },
            { text: "✖️ Cancelar", callback_data: `cancel:${planId}` },
          ],
        ],
      }
    : undefined;
  try {
    await call("sendMessage", { chat_id: chatId, text, parse_mode: "Markdown", reply_markup });
  } catch {
    // Si el texto del modelo rompe el Markdown de Telegram, lo mandamos plano.
    await call("sendMessage", { chat_id: chatId, text: text.replace(/\*/g, ""), reply_markup });
  }
}

const allowed = (chatId: number) => config.telegram.allowedChatIds.includes(String(chatId));

interface Update {
  update_id: number;
  message?: { chat: { id: number }; text?: string };
  callback_query?: { id: string; data?: string; message?: { chat: { id: number } } };
}

async function handleUpdate(u: Update) {
  if (u.message) {
    const chatId = u.message.chat.id;
    if (!allowed(chatId)) {
      await send(chatId, `Este bot es privado. Tu chat ID es ${chatId}: agrégalo a TELEGRAM_ALLOWED_CHAT_IDS en backend/.env y reinicia.`);
      return;
    }
    if (!u.message.text) return;
    await call("sendChatAction", { chat_id: chatId, action: "typing" }).catch(() => {});
    const typing = setInterval(() => call("sendChatAction", { chat_id: chatId, action: "typing" }).catch(() => {}), 4500);
    try {
      const reply = await handleChatMessage(`tg:${chatId}`, u.message.text);
      await send(chatId, reply.text, reply.plan?.id);
    } catch (err) {
      console.error("[telegram]", err);
      await send(chatId, "Tuve un problema procesando tu mensaje. Intenta de nuevo en un momento.").catch(() => {});
    } finally {
      clearInterval(typing);
    }
    return;
  }

  const cb = u.callback_query;
  if (cb?.message && cb.data) {
    const chatId = cb.message.chat.id;
    await call("answerCallbackQuery", { callback_query_id: cb.id }).catch(() => {});
    if (!allowed(chatId)) return;
    const [action, planId] = cb.data.split(":");
    const sessionId = `tg:${chatId}`;
    const text = action === "confirm" ? await confirmPlan(planId, sessionId) : cancelPlanText(planId, sessionId);
    await send(chatId, text);
  }
}

export function startTelegram() {
  if (!config.telegram.token) return false;
  let offset = 0;
  const loop = async () => {
    for (;;) {
      try {
        const updates = (await call("getUpdates", { offset, timeout: 30, allowed_updates: ["message", "callback_query"] })) as Update[];
        for (const u of updates) {
          offset = u.update_id + 1;
          // Cada mensaje en paralelo; el agente ya evita dos turnos simultáneos por chat.
          handleUpdate(u).catch((err) => console.error("[telegram]", err));
        }
      } catch (err) {
        console.error("[telegram] polling:", (err as Error).message);
        await new Promise((r) => setTimeout(r, 5000));
      }
    }
  };
  void loop();
  return true;
}
