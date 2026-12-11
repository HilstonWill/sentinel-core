import {
  WallbitError,
  WallbitUnknownOutcomeError,
  type AssetsQuery,
  type CheckingBalance,
  type InternalOperationRequest,
  type TradeRequest,
  type TransactionsQuery,
  type WallbitApi,
} from "./types.js";

const BASE_URL = "https://api.wallbit.io/api/public/v1";
const TIMEOUT_MS = 20_000;

const STATUS_HINTS: Record<number, string> = {
  400: "Parámetros inválidos",
  401: "API key inválida o ausente",
  403: "La API key no tiene permiso para esta operación (¿falta el permiso trade?)",
  404: "Recurso no encontrado",
  412: "KYC incompleto o cuenta bloqueada",
  422: "Datos inválidos",
  429: "Límite de peticiones alcanzado",
};

type Query = Record<string, string | number | undefined>;

export class LiveWallbit implements WallbitApi {
  readonly kind = "live" as const;

  constructor(private readonly apiKey: string) {}

  private async request(
    method: "GET" | "POST",
    path: string,
    opts: { query?: Query; body?: unknown } = {},
  ): Promise<unknown> {
    const url = new URL(BASE_URL + path);
    for (const [key, value] of Object.entries(opts.query ?? {})) {
      if (value !== undefined && value !== "") url.searchParams.set(key, String(value));
    }
    const isWrite = method !== "GET" && !path.startsWith("/fees");

    let res: Response;
    try {
      res = await fetch(url, {
        method,
        redirect: "error", // la key solo viaja a api.wallbit.io
        signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: {
          "X-API-Key": this.apiKey,
          Accept: "application/json",
          ...(opts.body ? { "Content-Type": "application/json" } : {}),
        },
        body: opts.body ? JSON.stringify(opts.body) : undefined,
      });
    } catch (err) {
      // En escrituras no reintentamos: la API no documenta claves de idempotencia.
      if (isWrite) {
        throw new WallbitUnknownOutcomeError(
          `No hubo respuesta de Wallbit (${(err as Error).message}). Revisa la app antes de reintentar.`,
        );
      }
      throw err;
    }

    const text = await res.text();
    let data: unknown = text;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      /* respuesta no JSON */
    }

    if (!res.ok) {
      const apiMessage =
        data && typeof data === "object" && "message" in data ? String((data as { message: unknown }).message) : "";
      const hint = STATUS_HINTS[res.status] ?? `Error HTTP ${res.status}`;
      const retryAfter = Number(res.headers.get("retry-after")) || undefined;
      throw new WallbitError(apiMessage ? `${hint}: ${apiMessage}` : hint, res.status, data, retryAfter);
    }
    return data;
  }

  async checkingBalance(): Promise<CheckingBalance[]> {
    const res = (await this.request("GET", "/balance/checking")) as { data?: CheckingBalance[] };
    return Array.isArray(res?.data) ? res.data : [];
  }

  stocksPortfolio() {
    return this.request("GET", "/balance/stocks");
  }

  transactions(query: TransactionsQuery) {
    return this.request("GET", "/transactions", { query: { ...query } });
  }

  listAssets(query: AssetsQuery) {
    return this.request("GET", "/assets", { query: { ...query } });
  }

  getAsset(symbol: string) {
    return this.request("GET", `/assets/${encodeURIComponent(symbol.toUpperCase())}`);
  }

  internalOperation(body: InternalOperationRequest) {
    return this.request("POST", "/operations/internal", { body });
  }

  createTrade(body: TradeRequest) {
    return this.request("POST", "/trades", { body });
  }
}
