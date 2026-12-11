import { useEffect, useRef, useState } from "react";
import type { Plan } from "../api";
import { PlanCard } from "./PlanCard";
import { RichText } from "./RichText";

export interface ChatMessage {
  id: string;
  role: "user" | "agent";
  text: string;
  steps?: string[];
  planId?: string;
  error?: boolean;
}

interface Props {
  messages: ChatMessage[];
  plans: Record<string, Plan>;
  thinking: boolean;
  busyPlan: string | null;
  onSend: (text: string) => void;
  onConfirm: (id: string) => void;
  onCancel: (id: string) => void;
  onReset: () => void;
}

const SUGGESTIONS = [
  "¿En qué gasté este mes?",
  "Invierte 10 dólares en lo que más uso",
  "¿Cuánto tengo en mi portafolio?",
  "Pon 5 dólares en un ETF del S&P 500",
];

const THINKING_STEPS = ["Revisando tu cuenta", "Analizando tus gastos", "Buscando empresas en Wallbit", "Armando el plan"];

export function ChatPanel({ messages, plans, thinking, busyPlan, onSend, onConfirm, onCancel, onReset }: Props) {
  const [draft, setDraft] = useState("");
  const [tick, setTick] = useState(0);
  const endRef = useRef<HTMLDivElement>(null);

  // Con llaves: en Chrome reciente scrollIntoView devuelve una Promise, y un efecto que
  // devuelve algo que no es una función rompe React al desmontar (pantalla en blanco).
  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, thinking, plans]);
  useEffect(() => {
    if (!thinking) {
      setTick(0);
      return;
    }
    const t = setInterval(() => setTick((n) => n + 1), 2200);
    return () => clearInterval(t);
  }, [thinking]);

  const submit = (text: string) => {
    const t = text.trim();
    if (!t || thinking) return;
    setDraft("");
    onSend(t);
  };

  return (
    <section className="panel chat">
      <div className="panel-head">
        <h2>Agente Sentinel</h2>
        <button className="ghost small" onClick={onReset} disabled={thinking}>
          Nueva conversación
        </button>
      </div>

      <div className="messages">
        {messages.length === 0 && (
          <div className="empty">
            <p>
              Te ayudo a <strong>ser dueño de lo que usas</strong>: reviso tus gastos y te propongo comprar acciones de esas
              empresas. Nunca compro sin tu confirmación.
            </p>
            <div className="suggestions">
              {SUGGESTIONS.map((s) => (
                <button key={s} className="chip-btn" onClick={() => submit(s)}>
                  {s}
                </button>
              ))}
            </div>
          </div>
        )}

        {messages.map((m) => (
          <div key={m.id} className={`msg msg-${m.role}${m.error ? " msg-error" : ""}`}>
            {m.steps && m.steps.length > 0 && (
              <div className="steps">
                {[...new Set(m.steps)].map((s) => (
                  <span key={s} className="step">
                    ✓ {s}
                  </span>
                ))}
              </div>
            )}
            <div className="bubble">
              <RichText text={m.text} />
            </div>
            {m.planId && plans[m.planId] && (
              <PlanCard
                plan={plans[m.planId]}
                busy={busyPlan === m.planId}
                onConfirm={() => onConfirm(m.planId!)}
                onCancel={() => onCancel(m.planId!)}
              />
            )}
          </div>
        ))}

        {thinking && (
          <div className="msg msg-agent">
            <div className="bubble thinking">
              <span className="dots">
                <i />
                <i />
                <i />
              </span>
              {THINKING_STEPS[Math.min(tick, THINKING_STEPS.length - 1)]}…
            </div>
          </div>
        )}
        <div ref={endRef} />
      </div>

      <form
        className="composer"
        onSubmit={(e) => {
          e.preventDefault();
          submit(draft);
        }}
      >
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="Ej.: invierte 10 dólares en lo que más uso"
          disabled={thinking}
          maxLength={2000}
          aria-label="Mensaje para el agente"
        />
        <button className="primary" type="submit" disabled={thinking || !draft.trim()}>
          Enviar
        </button>
      </form>
    </section>
  );
}
