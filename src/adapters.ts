import * as sdk from "./clients.js";
import { network } from "./clients.js";
import { symbol, type Market } from "./schema.js";

export const DAY = 86400000;
type Row = readonly unknown[];
function candle([time, open, high, low, close, volume]: Row) {
  return {
    time: Number(time),
    open: Number(open),
    high: Number(high),
    low: Number(low),
    close: Number(close),
    volume: Number(volume),
  };
}
function snapshot(
  rows: Row[],
  price: unknown,
  tick: unknown,
  step: unknown,
  min?: unknown,
  notional?: unknown,
) {
  return {
    candles: rows.map(candle),
    price: Number(price),
    rules: {
      tickSize: Number(tick),
      quantityStep: Number(step),
      minQuantity: Number(min) || undefined,
      minNotional: Number(notional) || undefined,
    },
  };
}
const increment = (decimals: unknown) => Number("1e-" + decimals);

export async function readMarket(m: Market, limit: number, end: number) {
  const pair = symbol(m);
  const start = end - (limit - 1) * DAY;
  const query = { symbol: pair };
  switch (m.exchange) {
    case "gateio": {
      const c = new sdk.Gate({}, network);
      const params = { currency_pair: pair };
      const [rows, t, r] = await Promise.all([
        c.getSpotCandles({ ...params, interval: "1d", limit }),
        c.getSpotTicker(params),
        c.getSpotCurrencyPair(params),
      ]);
      return snapshot(
        rows.map(([s, , close, h, l, o, v]) => [+s * 1000, o, h, l, close, v]),
        t[0].last,
        increment(r.precision),
        increment(r.amount_precision),
        r.min_base_amount,
        r.min_quote_amount,
      );
    }
    case "kucoin": {
      const c = new sdk.Kucoin({}, network);
      const [rows, t, { data: r }] = await Promise.all([
        c.getKlines({ ...query, type: "1day", startAt: start / 1000 }),
        c.getTicker(query),
        c.getSymbol(query),
      ]);
      return snapshot(
        rows.data.map(([s, o, close, h, l, v]) => [
          +s * 1000,
          o,
          h,
          l,
          close,
          v,
        ]),
        t.data.price,
        r.priceIncrement,
        r.baseIncrement,
        r.baseMinSize,
        r.minFunds,
      );
    }
    case "coinbase": {
      const c = new sdk.CoinbasePublic({}, network);
      const params = { product_id: pair };
      const [rows, t, r] = await Promise.all([
        c.getProductCandles({
          ...params,
          granularity: 86400,
          start: new Date(start).toISOString(),
          end: new Date(end).toISOString(),
        }),
        c.getProductTicker(params),
        c.getProduct(params),
      ]);
      return snapshot(
        rows.map(([s, l, h, o, close, v]: number[]) => [
          s * 1000,
          o,
          h,
          l,
          close,
          v,
        ]),
        t.price,
        r.quote_increment,
        r.base_increment,
        r.base_min_size,
        r.min_market_funds,
      );
    }
    case "hyperliquid": {
      const c = new sdk.Hyperliquid({}, network);
      const [rows, t, meta] = await Promise.all([
        c.getCandles({
          coin: pair,
          interval: "1d",
          startTime: start,
          endTime: end,
        }),
        c.getAllMids(),
        c.getPerpMetadata(),
      ]);
      const decimals = meta.universe.find((x) => x.name === pair)!.szDecimals;
      const price = Number(t[pair]);
      // Perps allow five significant figures or integer prices, with at most 6 - szDecimals decimal places.
      return snapshot(
        rows.map((x) => [x.t, x.o, x.h, x.l, x.c, x.v]),
        price,
        increment(
          Math.max(
            0,
            Math.min(6 - decimals, 4 - Math.floor(Math.log10(price))),
          ),
        ),
        increment(decimals),
        undefined,
        10,
      );
    }
    case "kraken": {
      const c = new sdk.Kraken({}, network);
      const params = { pair };
      const [rows, t, meta] = await Promise.all([
        c.getCandles({ ...params, interval: 1440, since: start / 1000 }),
        c.getTicker(params),
        c.getAssetPairs(params),
      ]);
      const r = Object.values(meta.result)[0];
      const data = Object.values(rows.result).find(
        (x) => typeof x !== "number",
      )!;
      return snapshot(
        data.map(([s, o, h, l, close, , v]) => [s * 1000, o, h, l, close, v]),
        Object.values(t.result)[0].c[0],
        r.tick_size ?? increment(r.pair_decimals),
        increment(r.lot_decimals),
        r.ordermin,
        r.costmin,
      );
    }
    case "htx": {
      const c = new sdk.Htx({}, network);
      // HTX daily bars use a different rollover. Rebuild UTC days from complete hours.
      const [rows, t, meta] = await Promise.all([
        c.getKlines({ ...query, period: "60min", size: limit * 24 }),
        c.getTicker(query),
        c.getMarketSymbolsSettings(),
      ]);
      const r = meta.data.find((x) => x.symbol === pair)!;
      const hours = new Map(rows.data.map((x) => [x.id * 1000, x]));
      const bars: Row[] = [];
      for (let day = start; day < end; day += DAY) {
        const h = Array.from({ length: 24 }, (_, i) =>
          hours.get(day + (i * DAY) / 24)!,
        );
        if (h.every(Boolean))
          bars.push([
            day,
            h[0].open,
            Math.max(...h.map((x) => x.high)),
            Math.min(...h.map((x) => x.low)),
            h[23].close,
            h.reduce((sum, x) => sum + x.amount, 0),
          ]);
      }
      return snapshot(
        bars,
        t.tick.close,
        increment(r.pp),
        increment(r.ap),
        r.lominoa,
        r.minov,
      );
    }
    case "binance": {
      const c = new sdk.Binance({ disableTimeSync: true }, network);
      const [rows, t, meta] = await Promise.all([
        c.getKlines({ ...query, interval: "1d", limit }),
        c.getSymbolPriceTicker(query),
        c.getExchangeInfo(query),
      ]);
      const filters = meta.symbols[0].filters;
      const lot = filters.find((f) => f.filterType === "LOT_SIZE");
      const price = filters.find((f) => f.filterType === "PRICE_FILTER");
      const min = filters.find(
        (f) => f.filterType === "NOTIONAL" || f.filterType === "MIN_NOTIONAL",
      );
      return snapshot(
        rows,
        (Array.isArray(t) ? t[0] : t).price,
        price?.tickSize,
        lot?.stepSize,
        lot?.minQty,
        min?.minNotional,
      );
    }
    case "bybit": {
      const c = new sdk.Bybit({}, network);
      const params = { ...query, category: "spot" as const };
      const [rows, t, meta] = await Promise.all([
        c.getKline({ ...params, interval: "D", limit }),
        c.getTickers(params),
        c.getInstrumentsInfo(params),
      ]);
      const r = meta.result.list[0];
      return snapshot(
        rows.result.list,
        t.result.list[0].lastPrice,
        r.priceFilter.tickSize,
        r.lotSizeFilter.basePrecision,
        r.lotSizeFilter.minOrderQty,
        r.lotSizeFilter.minOrderAmt,
      );
    }
    case "okx": {
      const c = new sdk.Okx({}, network);
      const params = { instId: pair };
      const [rows, t, meta] = await Promise.all([
        c.getCandles({ ...params, bar: "1Dutc", limit: String(limit) }),
        c.getTicker(params),
        c.getInstruments({ ...params, instType: "SPOT" }),
      ]);
      return snapshot(
        rows,
        t[0].last,
        meta[0].tickSz,
        meta[0].lotSz,
        meta[0].minSz,
      );
    }
    case "bitget": {
      const c = new sdk.Bitget({}, network);
      const [rows, t, meta] = await Promise.all([
        c.getSpotCandles({
          ...query,
          granularity: "1Dutc",
          limit: String(limit),
        }),
        c.getSpotTicker(query),
        c.getSpotSymbolInfo(query),
      ]);
      const r = meta.data[0];
      return snapshot(
        rows.data,
        t.data[0].lastPr,
        increment(r.pricePrecision),
        increment(r.quantityPrecision),
        r.minTradeAmount,
        r.minTradeUSDT,
      );
    }
  }
}
