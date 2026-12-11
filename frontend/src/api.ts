// Cliente del backend de Sentinel. El frontend nunca habla directo con Wallbit.

export interface Order {
  symbol: string;
  amountUsd: number;
  reason: string;
}

export interface OrderResult {
  symbol: string;
  amountUsd: number;
  status: "ok" | "simulated" | "error" | "unknown";
  detail: string;
  shares?: number;
}

export interface Plan {
  id: string;
  summary: string;
  orders: Order[];
  totalUsd: number;
  status: "pending" | "executing" | "executed" | "partial" | "failed" | "cancelled" | "expired";
  real: boolean;
  transferUsd?: number;
  results?: OrderResult[];
  error?: string;
}

export interface Status {
  mode: "mock" | "live";
  realTrades: boolean;
  engine: "rules" | "claude";
  model: string | null;
  policyText: string;
  channels: { web: boolean; telegram: boolean; whatsapp: boolean };
}

export interface SpendingGroup {
  brand: string;
  symbol?: string;
  total: number;
  count: number;
}

export interface Overview {
  checking: { currency: string; balance: number }[];
  portfolio: { cashUsd?: number; positions: { symbol: string; shares: number }[] };
  spending: SpendingGroup[];
  periodDays: number;
  errors: string[];
}

export interface ChatResponse {
  text: string;
  steps: string[];
  plan: Plan | null;
}

export class UnauthorizedError extends Error {}

const TOKEN_KEY = "sentinel.token";
const SESSION_KEY = "sentinel.session";

export const getToken = () => localStorage.getItem(TOKEN_KEY) ?? "";
export const setToken = (t: string) => localStorage.setItem(TOKEN_KEY, t.trim());

function sessionId() {
  let id = localStorage.getItem(SESSION_KEY);
  if (!id) {
    // randomUUID solo existe en contextos seguros (https o localhost); en la red local usamos otro método.
    id = crypto.randomUUID?.() ?? Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");
    localStorage.setItem(SESSION_KEY, id);
  }
  return id;
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getToken();
  const res = await fetch(`/api${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      "x-session-id": sessionId(),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...init.headers,
    },
  });
  if (res.status === 401) throw new UnauthorizedError("Token requerido");
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as { error?: string }).error ?? `Error ${res.status}`);
  return data as T;
}

export const api = {
  status: () => request<Status>("/status"),
  overview: (days = 30) => request<Overview>(`/overview?days=${days}`),
  chat: (message: string) => request<ChatResponse>("/chat", { method: "POST", body: JSON.stringify({ message }) }),
  resetDemo: () => request<{ ok: true }>("/demo/reset", { method: "POST" }),
  reset: () => request<{ ok: true }>("/reset", { method: "POST" }),
  confirm: (id: string) => request<{ plan: Plan; text: string }>(`/plans/${id}/confirm`, { method: "POST" }),
  cancel: (id: string) => request<{ plan: Plan }>(`/plans/${id}/cancel`, { method: "POST" }),
};
