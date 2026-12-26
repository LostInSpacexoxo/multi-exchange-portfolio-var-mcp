import { z } from "zod";
export const exchanges = [
  "gateio",
  "kucoin",
  "coinbase",
  "hyperliquid",
  "kraken",
  "htx",
  "binance",
  "bybit",
  "okx",
  "bitget",
] as const;
export type Exchange = (typeof exchanges)[number];
export const market = z.strictObject({
  exchange: z.enum(exchanges),
  asset: z
    .string()
    .regex(/^[A-Z0-9]{2,16}$/)
    .describe("Base asset, e.g. BTC"),
});
export type Market = z.infer<typeof market>;
export function symbol({ exchange, asset }: Market) {
  switch (exchange) {
    case "gateio":
      return asset + "_USDT";
    case "kucoin":
    case "okx":
      return asset + "-USDT";
    case "coinbase":
      return asset + "-USD";
    case "hyperliquid":
      return asset;
    case "kraken":
      return (asset === "BTC" ? "XBT" : asset) + "USD";
    case "htx":
      return asset.toLowerCase() + "usdt";
    default:
      return asset + "USDT";
  }
}
export const venues = exchanges.map((exchange) => {
  const prefix = exchange.toUpperCase();
  const requiredEnv =
    exchange === "hyperliquid"
      ? ["HYPERLIQUID_PRIVATE_KEY"]
      : [prefix + "_API_KEY", prefix + "_API_SECRET"];
  if (["okx", "bitget", "kucoin"].includes(exchange))
    requiredEnv.push(prefix + "_API_PASSPHRASE");
  if (exchange === "htx") requiredEnv.push("HTX_ACCOUNT_ID");
  const type = exchange === "hyperliquid" ? "perpetual" : "spot";
  return {
    exchange,
    candles: [type],
    ticker: [type],
    exampleSymbol: symbol({ exchange, asset: "BTC" }),
    requiredEnv,
  };
});
export const positive = z.number().positive().max(1e12);
export const rules = z.strictObject({
  tickSize: positive,
  quantityStep: positive,
  minQuantity: positive.optional(),
  minNotional: positive.optional(),
});
export const position = market.extend({
  price: positive,
  quantity: z
    .number()
    .min(-1e12)
    .max(1e12)
    .describe("Signed units of the base asset"),
  returns: z
    .array(z.number().gte(-1).max(100))
    .min(2)
    .max(5000)
    .describe("Aligned daily simple returns in chronological order"),
  rules: rules.optional(),
});
export type Position = z.infer<typeof position>;
export const positions = z.array(position).min(1).max(50);
export const confidence = z.number().gt(0.5).max(0.99999);
export const horizon = z.number().int().min(1).max(365);
export class InputError extends Error {}
