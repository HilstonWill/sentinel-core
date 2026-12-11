import { useCallback, useEffect, useState } from "react";
import { api, getToken, setToken, UnauthorizedError, type Overview, type Plan, type Status } from "./api";
import { ChatPanel, type ChatMessage } from "./components/ChatPanel";
import { OverviewPanel } from "./components/OverviewPanel";

const newId = () => Math.random().toString(36).slice(2);

export default function App() {
  const [status, setStatus] = useState<Status | null>(null);
  const [overview, setOverview] = useState<Overview | null>(null);
  const [loadingOverview, setLoadingOverview] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [plans, setPlans] = useState<Record<string, Plan>>({});
  const [thinking, setThinking] = useState(false);
  const [busyPlan, setBusyPlan] = useState<string | null>(null);
  const [needToken, setNeedToken] = useState(false);
  const [fatal, setFatal] = useState("");

  const handleError = useCallback((err: unknown) => {
    if (err instanceof UnauthorizedError) setNeedToken(true);
    return err instanceof Error ? err.message : String(err);
  }, []);

  const loadOverview = useCallback(async () => {
    setLoadingOverview(true);
    try {
      setOverview(await api.overview());
    } catch (err) {
      setFatal(handleError(err));
    } finally {
      setLoadingOverview(false);
    }
  }, [handleError]);

  const boot = useCallback(async () => {
    setFatal("");
    try {
      setStatus(await api.status());
      setNeedToken(false);
      await loadOverview();
    } catch (err) {
      const msg = handleError(err);
      if (!(err instanceof UnauthorizedError)) setFatal(`No pude conectar con el backend (${msg}). ¿Está corriendo en el puerto 3001?`);
    }
  }, [handleError, loadOverview]);

  useEffect(() => {
    void boot();
  }, [boot]);

  const send = async (text: string) => {
    setMessages((m) => [...m, { id: newId(), role: "user", text }]);
    setThinking(true);
    try {
      const res = await api.chat(text);
      if (res.plan) setPlans((p) => ({ ...p, [res.plan!.id]: res.plan! }));
      setMessages((m) => [...m, { id: newId(), role: "agent", text: res.text, steps: res.steps, planId: res.plan?.id }]);
    } catch (err) {
      setMessages((m) => [...m, { id: newId(), role: "agent", text: `No pude responder: ${handleError(err)}`, error: true }]);
    } finally {
      setThinking(false);
    }
  };

  const confirm = async (id: string) => {
    setBusyPlan(id);
    setPlans((p) => ({ ...p, [id]: { ...p[id], status: "executing" } }));
    try {
      const res = await api.confirm(id);
      setPlans((p) => ({ ...p, [id]: res.plan }));
      setMessages((m) => [...m, { id: newId(), role: "agent", text: res.text, error: res.plan.status === "failed" }]);
      void loadOverview();
    } catch (err) {
      setPlans((p) => ({ ...p, [id]: { ...p[id], status: "failed", error: handleError(err) } }));
    } finally {
      setBusyPlan(null);
    }
  };

  const cancel = async (id: string) => {
    setBusyPlan(id);
    try {
      const res = await api.cancel(id);
      setPlans((p) => ({ ...p, [id]: res.plan }));
    } catch (err) {
      setPlans((p) => ({ ...p, [id]: { ...p[id], error: handleError(err) } }));
    } finally {
      setBusyPlan(null);
    }
  };

  const resetDemo = async () => {
    if (!confirm("¿Reiniciar los datos de prueba? Se borran las compras y conversaciones de la demo.")) return;
    try {
      await api.resetDemo();
      setMessages([]);
      setPlans({});
      await loadOverview();
    } catch (err) {
      setFatal(handleError(err));
    }
  };

  const reset = async () => {
    await api.reset().catch(handleError);
    setMessages([]);
    setPlans({});
  };

  if (needToken) {
    return (
      <div className="token-gate">
        <form
          className="panel"
          onSubmit={(e) => {
            e.preventDefault();
            const value = new FormData(e.currentTarget).get("token");
            setToken(String(value ?? ""));
            void boot();
          }}
        >
          <h2>🔒 Acceso a Sentinel</h2>
          <p className="muted">Ingresa la contraseña de acceso (APP_TOKEN).</p>
          {getToken() && <p className="error small">Contraseña incorrecta, inténtalo de nuevo.</p>}
          <input name="token" type="password" autoFocus placeholder="Contraseña" />
          <button className="primary wide" type="submit">
            Entrar
          </button>
        </form>
      </div>
    );
  }

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand-title">
          <img src="/icon.svg" alt="" width={34} height={34} />
          <div>
            <h1>Sentinel</h1>
            <span className="tagline">Sé dueño de lo que usas · con Wallbit</span>
          </div>
        </div>
        {status && (
          <div className="mode">
            {status.mode === "mock" ? (
              <span className="badge badge-sim">Datos de prueba</span>
            ) : status.realTrades ? (
              <span className="badge badge-real">Wallbit · dinero real</span>
            ) : (
              <span className="badge badge-warn">Wallbit · órdenes simuladas</span>
            )}
            {status.channels.telegram && <span className="badge">Telegram</span>}
            {status.channels.whatsapp && <span className="badge">WhatsApp</span>}
          </div>
        )}
      </header>

      {status?.mode === "mock" && (
        <div className="banner demo">
          <span>
            🧪 <strong>Datos de prueba.</strong> La cuenta, los gastos y las compras son ficticios: no se mueve dinero real.
          </span>
          <button className="ghost small" onClick={resetDemo}>
            Reiniciar demo
          </button>
        </div>
      )}

      {fatal && <div className="banner error">{fatal}</div>}

      <main className="layout">
        <OverviewPanel overview={overview} loading={loadingOverview} onRefresh={loadOverview} onAsk={send} />
        <ChatPanel
          messages={messages}
          plans={plans}
          thinking={thinking}
          busyPlan={busyPlan}
          onSend={send}
          onConfirm={confirm}
          onCancel={cancel}
          onReset={reset}
        />
      </main>

      {status && (
        <footer className="rules">
          <details>
            <summary>🛡️ Reglas de seguridad del agente</summary>
            <pre>{status.policyText}</pre>
          </details>
        </footer>
      )}
    </div>
  );
}
