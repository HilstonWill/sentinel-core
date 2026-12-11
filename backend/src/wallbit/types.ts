// Formas de la API pública de Wallbit (https://developer.wallbit.io/docs).
// Las respuestas se tratan como `unknown` donde la documentación no fija el formato.

export type Account = "DEFAULT" | "INVESTMENT";

export interface CheckingBalance {
  currency: string;
  balance: number;
}

export interface TransactionsQuery {
  page?: number;
  limit?: 10 | 20 | 50;
  status?: string;
  type?: string;
  currency?: string;
  from_date?: string; // YYYY-MM-DD
  to_date?: string;
}

export interface AssetsQuery {
  category?: string;
  search?: string;
  page?: number;
  limit?: number; // máx. 50
}

export interface TradeRequest {
  symbol: string;
  direction: "BUY" | "SELL";
  currency: "USD";
  order_type: "MARKET";
  amount: number; // USD
}

export interface InternalOperationRequest {
  currency: "USD";
  from: Account;
  to: Account;
  amount: number;
}

export interface WallbitApi {
  readonly kind: "live" | "mock";
  checkingBalance(): Promise<CheckingBalance[]>;
  stocksPortfolio(): Promise<unknown>;
  transactions(query: TransactionsQuery): Promise<unknown>;
  listAssets(query: AssetsQuery): Promise<unknown>;
  getAsset(symbol: string): Promise<unknown>;
  internalOperation(body: InternalOperationRequest): Promise<unknown>;
  createTrade(body: TradeRequest): Promise<unknown>;
}

export class WallbitError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly body: unknown,
    readonly retryAfterSeconds?: number,
  ) {
    super(message);
    this.name = "WallbitError";
  }
}

/** Error de red/timeout en una escritura: no sabemos si Wallbit la procesó. */
export class WallbitUnknownOutcomeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WallbitUnknownOutcomeError";
  }
}
