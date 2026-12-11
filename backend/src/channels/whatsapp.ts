// WhatsApp vía Twilio (sandbox: sin aprobación de Meta). Twilio llama a POST /webhooks/whatsapp.
import crypto from "node:crypto";
import express, { type Request, type Response, type Router } from "express";
import { config } from "../config.js";
import { handleChatMessage } from "./conversation.js";

const WEBHOOK_PATH = "/webhooks/whatsapp";
const MAX_LEN = 1500; // WhatsApp/Twilio corta en 1600 caracteres

export const whatsappEnabled = () =>
  Boolean(config.whatsapp.accountSid && config.whatsapp.authToken && config.whatsapp.from && config.whatsapp.publicUrl);

/** Firma X-Twilio-Signature: HMAC-SHA1(url + parámetros ordenados) con el Auth Token, en base64. */
function validSignature(req: Request): boolean {
  const signature = req.header("x-twilio-signature") ?? "";
  const params = (req.body ?? {}) as Record<string, string>;
  const payload = Object.keys(params)
    .sort()
    .reduce((acc, key) => acc + key + params[key], config.whatsapp.publicUrl + WEBHOOK_PATH);
  const expected = crypto.createHmac("sha1", config.whatsapp.authToken).update(payload, "utf8").digest("base64");
  const a = Buffer.from(signature);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

async function sendWhatsApp(to: string, text: string) {
  const { accountSid, authToken, from } = config.whatsapp;
  for (let i = 0; i < text.length; i += MAX_LEN) {
    const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${accountSid}/Messages.json`, {
      method: "POST",
      headers: {
        Authorization: `Basic ${Buffer.from(`${accountSid}:${authToken}`).toString("base64")}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({ From: from, To: to, Body: text.slice(i, i + MAX_LEN) }),
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) throw new Error(`Twilio ${res.status}: ${await res.text()}`);
  }
}

export function whatsappRouter(): Router {
  const router = express.Router();
  router.post(WEBHOOK_PATH, express.urlencoded({ extended: false }), (req: Request, res: Response) => {
    if (!validSignature(req)) {
      res.status(403).send("Firma inválida");
      return;
    }
    // Respondemos de inmediato (Twilio espera máx. 15 s) y contestamos luego por la API REST.
    res.type("text/xml").send("<Response></Response>");

    const from = String(req.body?.From ?? "");
    const body = String(req.body?.Body ?? "");
    if (!config.whatsapp.allowedNumbers.includes(from)) {
      sendWhatsApp(from, `Este bot es privado. Agrega ${from} a WHATSAPP_ALLOWED_NUMBERS en backend/.env.`).catch((e) =>
        console.error("[whatsapp]", e.message),
      );
      return;
    }
    handleChatMessage(`wa:${from}`, body)
      .then((reply) => sendWhatsApp(from, reply.text))
      .catch((err) => {
        console.error("[whatsapp]", err);
        return sendWhatsApp(from, "Tuve un problema procesando tu mensaje. Intenta de nuevo en un momento.").catch(() => {});
      });
  });
  return router;
}
