import type { Overview } from "../api";

const usd = (n: number | undefined) =>
  n === undefined ? "—" : n.toLocaleString("es", { style: "currency", currency: "USD", minimumFractionDigits: 2 });

interface Props {
  overview: Overview | null;
  loading: boolean;
  onRefresh: () => void;
  onAsk: (prompt: string) => void;
}

export function OverviewPanel({ overview, loading, onRefresh, onAsk }: Props) {
  const checkingUsd = overview?.checking.find((b) => b.currency === "USD")?.balance;
  const listed = overview?.spending.filter((g) => g.symbol) ?? [];
  const max = Math.max(1, ...listed.map((g) => g.total));
  const listedTotal = listed.reduce((s, g) => s + g.total, 0);

  return (
    <section className="panel overview">
      <div className="panel-head">
        <h2>Tu cuenta</h2>
        <button className="ghost" onClick={onRefresh} disabled={loading} aria-label="Actualizar">
          {loading ? "…" : "↻"}
        </button>
      </div>

      <div className="stats">
        <div className="stat">
          <span className="label">Cuenta corriente</span>
          <span className="value">{usd(checkingUsd)}</span>
        </div>
        <div className="stat">
          <span className="label">Efectivo para invertir</span>
          <span className="value">{usd(overview?.portfolio.cashUsd)}</span>
        </div>
      </div>

      {overview && overview.portfolio.positions.length > 0 && (
        <div className="positions">
          {overview.portfolio.positions.map((p) => (
            <span key={p.symbol} className="chip">
              {p.symbol} · {Number(p.shares.toFixed(6))}
            </span>
          ))}
        </div>
      )}

      <div className="panel-head">
        <h2>Tus gastos → tus acciones</h2>
        <span className="muted">últimos {overview?.periodDays ?? 30} días</span>
      </div>

      {listed.length === 0 && !loading && (
        <p className="muted">No encontré gastos en empresas que coticen. Pregúntale al agente para que los revise en detalle.</p>
      )}

      <ul className="spending">
        {listed.map((g) => (
          <li key={g.brand}>
            <div className="spend-row">
              <span className="brand">{g.brand}</span>
              <span className="arrow">→</span>
              <span className="ticker">{g.symbol}</span>
              <span className="amount">{usd(g.total)}</span>
            </div>
            <div className="bar">
              <div style={{ width: `${(g.total / max) * 100}%` }} />
            </div>
          </li>
        ))}
      </ul>

      {listed.length > 0 && (
        <button className="primary wide" onClick={() => onAsk("Invierte 10 dólares en las empresas donde más gasto")}>
          Sé dueño de lo que usas · {usd(listedTotal)} gastados
        </button>
      )}

      {overview?.errors.length ? <p className="error small">⚠️ {overview.errors.join(" · ")}</p> : null}
    </section>
  );
}
