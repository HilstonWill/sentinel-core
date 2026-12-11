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

const ASSETS: MockAsset[] = [
  { symbol: "UBER", name: "Uber Technologies", price: 74.2, sector: "Technology", categories: ["TECHNOLOGY", "MOST_POPULAR"], description: "Movilidad y delivery." },
  { symbol: "NFLX", name: "Netflix", price: 98.5, sector: "Communication Services", categories: ["TECHNOLOGY", "MOST_POPULAR"], description: "Streaming de series y películas." },
  { symbol: "SPOT", name: "Spotify Technology", price: 612.3, sector: "Communication Services", categories: ["TECHNOLOGY"], description: "Streaming de música y podcasts." },
  { symbol: "AMZN", name: "Amazon.com", price: 221.4, sector: "Consumer Cyclical", categories: ["TECHNOLOGY", "MOST_POPULAR"], description: "E-commerce y nube (AWS)." },
  { symbol: "AAPL", name: "Apple", price: 248.1, sector: "Technology", categories: ["TECHNOLOGY", "MOST_POPULAR", "DIVIDENDS"], description: "iPhone, Mac y servicios." },
  { symbol: "MCD", name: "McDonald's", price: 301.7, sector: "Consumer Cyclical", categories: ["CONSUMER_GOODS", "DIVIDENDS"], description: "Cadena global de restaurantes." },
  { symbol: "SBUX", name: "Starbucks", price: 96.4, sector: "Consumer Cyclical", categories: ["CONSUMER_GOODS", "DIVIDENDS"], description: "Cadena global de cafeterías." },
  { symbol: "GOOGL", name: "Alphabet", price: 187.9, sector: "Communication Services", categories: ["TECHNOLOGY", "MOST_POPULAR"], description: "Google, YouTube y Google Cloud." },
  { symbol: "MELI", name: "MercadoLibre", price: 2010.0, sector: "Consumer Cyclical", categories: ["TECHNOLOGY", "ARGENTINA_ADR"], description: "E-commerce y fintech en Latinoamérica." },
  { symbol: "VOO", name: "Vanguard S&P 500 ETF", price: 552.6, sector: "ETF", categories: ["ETF", "MOST_POPULAR"], description: "ETF que replica el S&P 500." },
  { symbol: "QQQ", name: "Invesco QQQ Trust", price: 515.2, sector: "ETF", categories: ["ETF"], description: "ETF que replica el Nasdaq-100." },
];

const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();

const TRANSACTIONS = [
  ["Uber *Trip", 12.4, 1], ["Netflix.com", 15.49, 2], ["Spotify P2B1C3", 10.99, 3], ["Uber *Trip", 8.75, 4],
  ["AMAZON MKTPLACE", 34.9, 5], ["McDonald's #1234", 9.3, 6], ["Starbucks Store 554", 6.2, 7], ["Uber *Eats", 18.6, 9],
  ["Apple.com/bill iCloud", 2.99, 10], ["AMAZON PRIME", 14.99, 12], ["Uber *Trip", 11.1, 14], ["MERCADOLIBRE", 27.5, 16],
  ["Starbucks Store 554", 5.9, 18], ["YouTube Premium", 11.99, 20], ["Bodega Don Pepe", 7.4, 21], ["Uber *Trip", 9.8, 23],
] as const;

export class MockWallbit implements WallbitApi {
  readonly kind = "mock" as const;
  private checking = 250;
  private investmentCash = 5;
  private positions = new Map<string, number>([["VOO", 0.05]]);
  private tx = [
    { uuid: "tx-dep-1", type: "DEPOSIT", status: "COMPLETED", amount: 500, currency: "USD", description: "Depósito ACH", created_at: daysAgo(25) },
    ...TRANSACTIONS.map(([merchant, amount, d], i) => ({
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
    return { data: { symbol: asset.symbol, direction: "BUY", order_type: "MARKET", status: "REQUESTED", amount: body.amount, shares: round(shares, 6) } };
  }
}

function round(n: number, digits = 2) {
  const f = 10 ** digits;
  return Math.round(n * f) / f;
}
