// Cuenta de demostración en memoria: permite probar todo sin dinero real.
import {
  WallbitError,
  type AssetsQuery,
  type CheckingBalance,
  type InternalOperationRequest,
  type TradeRequest,
  type TransactionsQuery,
  type WallbitApi,
} from "./types.js";

interface MockAsset {
  symbol: string;
  name: string;
  price: number;
  sector: string;
  categories: string[];
  description: string;
}

// Datos de prueba: precios y movimientos ficticios, pensados para una demo realista.
const ASSETS: MockAsset[] = [
  { symbol: "UBER", name: "Uber Technologies", price: 74.2, sector: "Technology", categories: ["TECHNOLOGY", "MOST_POPULAR"], description: "Plataforma de movilidad y delivery (Uber y Uber Eats)." },
  { symbol: "NFLX", name: "Netflix", price: 98.5, sector: "Communication Services", categories: ["TECHNOLOGY", "MOST_POPULAR"], description: "Streaming de series y películas." },
  { symbol: "SPOT", name: "Spotify Technology", price: 612.3, sector: "Communication Services", categories: ["TECHNOLOGY"], description: "Streaming de música y podcasts." },
  { symbol: "AMZN", name: "Amazon.com", price: 221.4, sector: "Consumer Cyclical", categories: ["TECHNOLOGY", "MOST_POPULAR"], description: "E-commerce, Prime Video y nube (AWS)." },
  { symbol: "AAPL", name: "Apple", price: 248.1, sector: "Technology", categories: ["TECHNOLOGY", "MOST_POPULAR", "DIVIDENDS"], description: "iPhone, Mac y servicios como iCloud y Apple Music." },
  { symbol: "MCD", name: "McDonald's", price: 301.7, sector: "Consumer Cyclical", categories: ["CONSUMER_GOODS", "DIVIDENDS"], description: "Cadena global de restaurantes." },
  { symbol: "SBUX", name: "Starbucks", price: 96.4, sector: "Consumer Cyclical", categories: ["CONSUMER_GOODS", "DIVIDENDS"], description: "Cadena global de cafeterías." },
  { symbol: "GOOGL", name: "Alphabet", price: 187.9, sector: "Communication Services", categories: ["TECHNOLOGY", "MOST_POPULAR"], description: "Google, YouTube y Google Cloud." },
  { symbol: "MELI", name: "MercadoLibre", price: 2010.0, sector: "Consumer Cyclical", categories: ["TECHNOLOGY", "ARGENTINA_ADR"], description: "E-commerce y fintech líder en Latinoamérica." },
  { symbol: "DIS", name: "Walt Disney", price: 112.8, sector: "Communication Services", categories: ["MOST_POPULAR", "DIVIDENDS"], description: "Entretenimiento, parques y Disney+." },
  { symbol: "MSFT", name: "Microsoft", price: 468.3, sector: "Technology", categories: ["TECHNOLOGY", "MOST_POPULAR", "DIVIDENDS"], description: "Windows, Office, Xbox y Azure." },
  { symbol: "KO", name: "Coca-Cola", price: 71.4, sector: "Consumer Defensive", categories: ["CONSUMER_GOODS", "DIVIDENDS"], description: "Bebidas: Coca-Cola, Inca Kola, Sprite y más." },
  { symbol: "NKE", name: "Nike", price: 78.9, sector: "Consumer Cyclical", categories: ["CONSUMER_GOODS"], description: "Ropa y calzado deportivo." },
  { symbol: "ABNB", name: "Airbnb", price: 138.6, sector: "Consumer Cyclical", categories: ["TECHNOLOGY"], description: "Alojamientos y experiencias de viaje." },
  { symbol: "META", name: "Meta Platforms", price: 612.0, sector: "Communication Services", categories: ["TECHNOLOGY", "MOST_POPULAR"], description: "Facebook, Instagram y WhatsApp." },
  { symbol: "VOO", name: "Vanguard S&P 500 ETF", price: 552.6, sector: "ETF", categories: ["ETF", "MOST_POPULAR"], description: "ETF que replica a las 500 mayores empresas de EE. UU." },
  { symbol: "QQQ", name: "Invesco QQQ Trust", price: 515.2, sector: "ETF", categories: ["ETF"], description: "ETF que replica el Nasdaq-100 (tecnológicas)." },
];

const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000 - 3_600_000 * ((n * 7) % 11)).toISOString();

// [comercio, monto USD, hace cuántos días]
const CARD_PAYMENTS: Array<[string, number, number]> = [
  ["Uber *Trip", 12.4, 1], ["Netflix.com", 15.49, 2], ["Spotify P2B1C3", 10.99, 3], ["Uber *Trip", 8.75, 3],
  ["AMAZON MKTPLACE PMTS", 34.9, 4], ["McDonald's #1234", 9.3, 5], ["Starbucks Store 554", 6.2, 5], ["Uber *Eats", 18.6, 6],
  ["Apple.com/bill iCloud", 2.99, 7], ["Coca-Cola FEMSA Maquina", 1.5, 7], ["Disney Plus", 10.99, 8], ["Uber *Trip", 11.1, 9],
  ["AMAZON PRIME", 14.99, 10], ["MERCADOLIBRE", 27.5, 11], ["Starbucks Store 554", 5.9, 12], ["YouTube Premium", 11.99, 13],
  ["Bodega Don Pepe", 7.4, 13], ["Uber *Trip", 9.8, 14], ["Xbox Game Pass Microsoft", 16.99, 15], ["McDonald's #1234", 7.8, 16],
  ["Nike.com", 64.0, 17], ["Uber *Eats", 22.3, 18], ["Tambo+ Miraflores", 4.6, 19], ["Airbnb * HM4KQ", 58.0, 21],
  ["Starbucks Store 554", 6.5, 22], ["Uber *Trip", 7.9, 23], ["AMAZON MKTPLACE PMTS", 19.99, 25], ["Coca-Cola FEMSA Maquina", 1.5, 26],
  ["Apple.com/bill Music", 10.99, 27], ["Uber *Trip", 13.2, 28],
];

function initialTransactions() {
  return [
    { uuid: "tx-dep-1", type: "DEPOSIT", status: "COMPLETED", amount: 600, currency: "USD", description: "Depósito ACH - Sueldo", created_at: daysAgo(24) },
    { uuid: "tx-dep-2", type: "DEPOSIT", status: "COMPLETED", amount: 150, currency: "USD", description: "Depósito USDC", created_at: daysAgo(9) },
    ...CARD_PAYMENTS.map(([merchant, amount, d], i) => ({
      uuid: `tx-${i + 1}`,
      type: "CARD_PAYMENT",
      status: "COMPLETED",
      amount: -amount,
      currency: "USD",
      merchant_name: merchant,
      description: merchant,
      created_at: daysAgo(d),
    })),
  ];
}

export class MockWallbit implements WallbitApi {
  readonly kind = "mock" as const;
  private checking = 0;
  private investmentCash = 0;
  private positions = new Map<string, number>();
  private tx: Array<Record<string, unknown> & { created_at: string }> = [];

  constructor() {
    this.reset();
  }

  /** Deja la cuenta de prueba como nueva (para empezar cada demo igual). */
  reset() {
    this.checking = 482.35;
    this.investmentCash = 3.2;
    this.positions = new Map([
      ["VOO", 0.0905],
      ["AAPL", 0.1612],
    ]);
    this.tx = initialTransactions();
  }

  async checkingBalance(): Promise<CheckingBalance[]> {
    return [{ currency: "USD", balance: round(this.checking) }];
  }

  async stocksPortfolio() {
    return {
      data: {
        usd_balance: round(this.investmentCash),
        assets: [...this.positions].map(([symbol, shares]) => ({ symbol, shares: round(shares, 6) })),
      },
    };
  }

  async transactions(q: TransactionsQuery) {
    const limit = q.limit ?? 20;
    const page = q.page ?? 1;
    const rows = this.tx
      .filter((t) => !q.from_date || t.created_at.slice(0, 10) >= q.from_date)
      .filter((t) => !q.to_date || t.created_at.slice(0, 10) <= q.to_date)
      .sort((a, b) => b.created_at.localeCompare(a.created_at));
    return {
      data: {
        data: rows.slice((page - 1) * limit, page * limit),
        current_page: page,
        pages: Math.max(1, Math.ceil(rows.length / limit)),
        count: rows.length,
      },
    };
  }

  async listAssets(q: AssetsQuery) {
    const s = q.search?.toLowerCase();
    const rows = ASSETS.filter((a) => !q.category || a.categories.includes(q.category)).filter(
      (a) => !s || a.symbol.toLowerCase().includes(s) || a.name.toLowerCase().includes(s) || a.description.toLowerCase().includes(s),
    );
    return { data: rows.slice(0, q.limit ?? 10).map(({ description, ...a }) => a), current_page: 1, pages: 1, count: rows.length };
  }

  async getAsset(symbol: string) {
    const asset = ASSETS.find((a) => a.symbol === symbol.toUpperCase());
    if (!asset) throw new WallbitError("Recurso no encontrado", 404, { message: "Asset not found" });
    return { data: asset };
  }

  async internalOperation(body: InternalOperationRequest) {
    const fromChecking = body.from === "DEFAULT";
    const available = fromChecking ? this.checking : this.investmentCash;
    if (body.amount > available) throw new WallbitError("Datos inválidos: saldo insuficiente", 422, {});
    if (fromChecking) {
      this.checking -= body.amount;
      this.investmentCash += body.amount;
    } else {
      this.investmentCash -= body.amount;
      this.checking += body.amount;
    }
    this.tx.push({ uuid: crypto.randomUUID(), type: "INTERNAL_TRANSFER", status: "COMPLETED", amount: body.amount, currency: "USD", description: `Transferencia ${body.from} → ${body.to}`, created_at: new Date().toISOString() });
    return { uuid: crypto.randomUUID(), status: "COMPLETED", source_amount: body.amount, source_currency: { code: "USD" }, dest_currency: { code: "USD" } };
  }

  async createTrade(body: TradeRequest) {
    const asset = ASSETS.find((a) => a.symbol === body.symbol.toUpperCase());
    if (!asset) throw new WallbitError("Recurso no encontrado", 404, { message: "Asset not found" });
    if (body.direction !== "BUY") throw new WallbitError("La demo solo admite compras", 422, {});
    if (body.amount > this.investmentCash + 1e-9) throw new WallbitError("Datos inválidos: saldo insuficiente en inversión", 422, {});
    const shares = body.amount / asset.price;
    this.investmentCash -= body.amount;
    this.positions.set(asset.symbol, (this.positions.get(asset.symbol) ?? 0) + shares);
    this.tx.push({ uuid: crypto.randomUUID(), type: "TRADE", status: "COMPLETED", amount: body.amount, currency: "USD", description: `Compra ${asset.symbol}`, created_at: new Date().toISOString() });
    return { data: { symbol: asset.symbol, direction: "BUY", order_type: "MARKET", status: "REQUESTED", amount: body.amount, shares: round(shares, 6) } };
  }
}

function round(n: number, digits = 2) {
  const f = 10 ** digits;
  return Math.round(n * f) / f;
}
