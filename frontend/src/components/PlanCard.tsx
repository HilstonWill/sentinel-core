import type { Plan } from "../api";

interface Props {
  plan: Plan;
  busy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

const STATUS: Record<Plan["status"], string> = {
  pending: "Esperando tu confirmación",
  executing: "Ejecutando…",
  executed: "Ejecutado",
  partial: "Ejecutado en parte",
  failed: "Falló",
  cancelled: "Cancelado",
  expired: "Expirado",
};

const ICON = { ok: "✅", simulated: "🧪", error: "❌", unknown: "⚠️" } as const;

export function PlanCard({ plan, busy, onConfirm, onCancel }: Props) {
  return (
    <div className={`plan plan-${plan.status}`}>
      <div className="plan-head">
        <span className="plan-title">Plan {plan.id}</span>
        <span className={`badge ${plan.real ? "badge-real" : "badge-sim"}`}>{plan.real ? "Dinero real" : "Simulación"}</span>
      </div>
      {plan.summary && <p className="plan-summary">{plan.summary}</p>}

      <ul className="orders">
        {plan.orders.map((o) => {
          const r = plan.results?.find((x) => x.symbol === o.symbol);
          return (
            <li key={o.symbol}>
              <div className="order-main">
                <span className="ticker">{r ? `${ICON[r.status]} ` : ""}{o.symbol}</span>
                <span className="amount">${o.amountUsd.toFixed(2)}</span>
              </div>
              <span className="reason">{r?.shares ? `≈ ${r.shares} acciones · ` : ""}{r && r.status !== "ok" ? r.detail : o.reason}</span>
            </li>
          );
        })}
      </ul>

      <div className="plan-total">
        <span>Total</span>
        <strong>${plan.totalUsd.toFixed(2)}</strong>
      </div>
      {plan.transferUsd ? <p className="muted small">Se movieron ${plan.transferUsd.toFixed(2)} de la cuenta corriente a inversión.</p> : null}
      {plan.error && <p className="error small">{plan.error}</p>}

      {plan.status === "pending" ? (
        <div className="plan-actions">
          <button className="ghost" onClick={onCancel} disabled={busy}>
            Cancelar
          </button>
          <button className="primary" onClick={onConfirm} disabled={busy}>
            {busy ? "Ejecutando…" : `Confirmar e invertir $${plan.totalUsd.toFixed(2)}`}
          </button>
        </div>
      ) : (
        <p className="plan-status">{STATUS[plan.status]}</p>
      )}
    </div>
  );
}
