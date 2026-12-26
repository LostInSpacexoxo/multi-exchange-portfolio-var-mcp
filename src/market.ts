import { z } from "zod";
import {
  market,
  positive,
  rules,
  InputError,
  symbol,
  type Market,
} from "./schema.js";
import { readMarket, DAY } from "./adapters.js";

export const marketInput = z.strictObject({
  markets: z.array(market).min(1).max(20),
  days: z.number().int().min(2).max(75).default(30),
  fixture: z.boolean().default(false),
});
function fixture(m: Market, limit: number, end: number) {
  const price = m.asset === "BTC" ? 60000 : m.asset === "ETH" ? 3000 : 100;
  const seed = Array.from(m.asset).reduce((a, c) => a + c.charCodeAt(0), 0);
  const candles = Array.from({ length: limit - 1 }, (_, i) => {
    const time = end - (limit - 1 - i) * DAY;
    const close = price * (1 + 0.07 * Math.sin(time / DAY + seed));
    return {
      time,
      open: close,
      high: close * 1.01,
      low: close * 0.99,
      close,
      volume: 100,
    };
  });
  return { price, candles, rules: { tickSize: 0.01, quantityStep: 0.00001 } };
}
type Snapshot =
  Awaited<ReturnType<typeof readMarket>> | ReturnType<typeof fixture>;
export function alignMarket(data: Snapshot, days: number, end: number) {
  const byTime = new Map(data.candles.map((c) => [c.time, c]));
  const candles = Array.from({ length: days + 1 }, (_, i) => {
    const bar = byTime.get(end - (days + 1 - i) * DAY);
    if (
      !bar ||
      ![bar.open, bar.high, bar.low, bar.close].every(
        (x) => Number.isFinite(x) && x > 0,
      ) ||
      !Number.isFinite(bar.volume) ||
      bar.volume < 0
    )
      throw new InputError("Incomplete UTC daily candle history");
    return bar;
  });
  const ratios = candles.slice(1).map((bar, i) => bar.close / candles[i].close);
  return {
    price: positive.parse(data.price),
    rules: rules.parse(data.rules),
    candles,
    returns: ratios.map((x) => x - 1),
    logReturns: ratios.map(Math.log),
  };
}
export async function fetchPortfolioMarketReturns(
  input: z.input<typeof marketInput>,
) {
  const { markets, days, fixture: offline } = marketInput.parse(input);
  const end = offline
    ? Date.UTC(2025, 0, 1)
    : Math.floor(Date.now() / DAY) * DAY;
  const series = [];
  for (const m of markets) {
    try {
      const snapshot = offline
        ? fixture(m, days + 2, end)
        : await readMarket(m, days + 2, end);
      series.push({
        ...m,
        symbol: symbol(m),
        ...alignMarket(snapshot, days, end),
      });
    } catch {
      throw new InputError(
        "Unable to load complete UTC market data for " +
          m.exchange +
          " " +
          symbol(m),
      );
    }
  }
  return {
    fixture: offline,
    dates: series[0].candles
      .slice(1)
      .map((c) => new Date(c.time).toISOString().slice(0, 10)),
    series,
  };
}
