import { z } from "zod";
import * as sdk from "./clients.js";
import { network } from "./clients.js";
import {
  market,
  positive,
  symbol,
  venues,
  InputError,
  type Exchange,
} from "./schema.js";
import { Decimal } from "decimal.js";

export const order = market
  .extend({
    side: z.enum(["buy", "sell"]),
    quantity: positive,
    price: positive,
    reduceOnly: z.boolean().optional(),
  })
  .refine(
    (o) => !o.reduceOnly || o.exchange === "hyperliquid",
    "reduceOnly is only supported for perpetuals",
  );
export type Order = z.infer<typeof order>;
export function orderPreview(input: Order) {
  const o = order.parse(input);
  const { exchange, side } = o;
  const pair = symbol(o);
  const size = new Decimal(o.quantity).toFixed();
  const price = new Decimal(o.price).toFixed();
  const upper = side === "buy" ? ("BUY" as const) : ("SELL" as const);
  switch (exchange) {
    case "gateio":
      return {
        exchange,
        method: "submitSpotOrder",
        params: {
          currency_pair: pair,
          side,
          type: "limit" as const,
          amount: size,
          price,
        },
      };
    case "kucoin":
      return {
        exchange,
        method: "submitHFOrder",
        params: { symbol: pair, type: "limit" as const, side, size, price },
      };
    case "coinbase":
      return {
        exchange,
        method: "submitOrder",
        params: {
          product_id: pair,
          side: upper,
          order_configuration: {
            limit_limit_gtc: {
              base_size: size,
              limit_price: price,
              post_only: false,
            },
          },
        },
      };
    case "hyperliquid":
      return {
        exchange,
        method: "submitLimitOrder",
        params: {
          symbol: pair,
          side,
          size,
          price,
          timeInForce: "GTC" as const,
          reduceOnly: o.reduceOnly ?? false,
        },
      };
    case "kraken":
      return {
        exchange,
        method: "submitOrder",
        params: {
          pair,
          type: side,
          ordertype: "limit" as const,
          volume: size,
          price,
        },
      };
    case "htx":
      return {
        exchange,
        method: "submitOrder",
        params: {
          "account-id": "${HTX_ACCOUNT_ID}",
          symbol: pair,
          type:
            side === "buy" ? ("buy-limit" as const) : ("sell-limit" as const),
          amount: size,
          price,
        },
      };
    case "binance":
      return {
        exchange,
        method: "submitNewOrder",
        params: {
          symbol: pair,
          side: upper,
          type: "LIMIT" as const,
          timeInForce: "GTC" as const,
          quantity: size,
          price,
        },
      };
    case "bybit":
      return {
        exchange,
        method: "submitOrder",
        params: {
          category: "spot" as const,
          symbol: pair,
          side: side === "buy" ? ("Buy" as const) : ("Sell" as const),
          orderType: "Limit" as const,
          qty: size,
          price,
        },
      };
    case "okx":
      return {
        exchange,
        method: "submitOrder",
        params: {
          instId: pair,
          tdMode: "cash" as const,
          side,
          ordType: "limit" as const,
          sz: size,
          px: price,
        },
      };
    case "bitget":
      return {
        exchange,
        method: "spotSubmitOrder",
        params: {
          symbol: pair,
          side,
          orderType: "limit" as const,
          force: "gtc" as const,
          size,
          price,
        },
      };
  }
}
export function credentials(exchange: Exchange) {
  const names = venues.find((v) => v.exchange === exchange)!.requiredEnv;
  const [apiKey, apiSecret, extra] = names.map((n) => {
    const value = process.env[n];
    if (!value?.trim())
      throw new InputError("Missing environment variable " + n);
    return value;
  });
  return { apiKey, apiSecret, extra };
}
type Keys = ReturnType<typeof credentials>;
function accepted(value: unknown) {
  if (typeof value === "number" && !Number.isSafeInteger(value)) throw Error();
  if (
    (typeof value !== "string" && typeof value !== "number") ||
    !/^[a-zA-Z0-9_-]{1,128}$/.test(String(value))
  )
    throw Error();
  return String(value);
}
function check(success: unknown) {
  if (!success) throw Error();
}
export async function place(o: Order, { apiKey, apiSecret, extra }: Keys) {
  const req = orderPreview(o);
  const auth = { apiKey, apiSecret };
  switch (req.exchange) {
    case "gateio":
      return accepted(
        (await new sdk.Gate(auth, network).submitSpotOrder(req.params)).id,
      );
    case "kucoin":
      return accepted(
        (
          await new sdk.Kucoin(
            { ...auth, apiPassphrase: extra },
            network,
          ).submitHFOrder(req.params)
        ).data.orderId,
      );
    case "coinbase": {
      const r = await new sdk.Coinbase(auth, network).submitOrder(req.params);
      check(r.success);
      return accepted(r.success_response?.order_id);
    }
    case "hyperliquid": {
      const r = await new sdk.Hyperliquid(
        { privateKey: apiKey },
        network,
      ).submitLimitOrder(req.params);
      if (r.status !== "ok") throw Error();
      const s = r.response.data.statuses[0];
      if ("error" in s) throw Error();
      return accepted("resting" in s ? s.resting.oid : s.filled.oid);
    }
    case "kraken":
      return accepted(
        (await new sdk.Kraken(auth, network).submitOrder(req.params)).result
          .txid?.[0],
      );
    case "htx":
      return accepted(
        (
          await new sdk.Htx(auth, network).submitOrder({
            ...req.params,
            "account-id": extra,
          })
        ).data,
      );
    case "binance":
      return accepted(
        (
          await new sdk.Binance(
            { api_key: apiKey, api_secret: apiSecret, disableTimeSync: true },
            network,
          ).submitNewOrder(req.params)
        ).orderId,
      );
    case "bybit": {
      const r = await new sdk.Bybit(
        { key: apiKey, secret: apiSecret },
        network,
      ).submitOrder(req.params);
      check(r.retCode === 0);
      return accepted(r.result.orderId);
    }
    case "okx": {
      const [r] = await new sdk.Okx(
        { ...auth, apiPass: extra },
        network,
      ).submitOrder(req.params);
      check(String(r.sCode) === "0");
      return accepted(r.ordId);
    }
    case "bitget": {
      const r = await new sdk.Bitget(
        { ...auth, apiPass: extra },
        network,
      ).spotSubmitOrder(req.params);
      check(r.code === "00000");
      return accepted(r.data.orderId);
    }
  }
}
export async function revoke(
  exchange: Exchange,
  pair: string,
  id: string,
  { apiKey, apiSecret, extra }: Keys,
) {
  const auth = { apiKey, apiSecret };
  switch (exchange) {
    case "gateio":
      check(
        (
          await new sdk.Gate(auth, network).cancelSpotOrder({
            currency_pair: pair,
            order_id: id,
          })
        ).id === id,
      );
      break;
    case "kucoin":
      check(
        (
          await new sdk.Kucoin(
            { ...auth, apiPassphrase: extra },
            network,
          ).cancelHFOrderSync({ symbol: pair, orderId: id })
        ).data.orderId === id,
      );
      break;
    case "coinbase": {
      const r = await new sdk.Coinbase(auth, network).cancelOrders({
        order_ids: [id],
      });
      check(r.results[0].success && r.results[0].order_id === id);
      break;
    }
    case "hyperliquid": {
      const r = await new sdk.Hyperliquid(
        { privateKey: apiKey },
        network,
      ).cancelOrders({ cancels: [{ a: pair, o: Number(id) }] });
      check(r.status === "ok" && r.response.data.statuses[0] === "success");
      break;
    }
    case "kraken":
      check(
        (await new sdk.Kraken(auth, network).cancelOrder({ txid: id })).result
          .count === 1,
      );
      break;
    case "htx":
      check(
        String(
          (await new sdk.Htx(auth, network).cancelOrderById({ orderId: id }))
            .data,
        ) === id,
      );
      break;
    case "binance":
      check(
        String(
          (
            await new sdk.Binance(
              { api_key: apiKey, api_secret: apiSecret, disableTimeSync: true },
              network,
            ).cancelOrder({ symbol: pair, orderId: Number(id) })
          ).orderId,
        ) === id,
      );
      break;
    case "bybit": {
      const r = await new sdk.Bybit(
        { key: apiKey, secret: apiSecret },
        network,
      ).cancelOrder({ category: "spot", symbol: pair, orderId: id });
      check(r.retCode === 0 && r.result.orderId === id);
      break;
    }
    case "okx": {
      const [r] = await new sdk.Okx(
        { ...auth, apiPass: extra },
        network,
      ).cancelOrder({ instId: pair, ordId: id });
      check(String(r.sCode) === "0" && r.ordId === id);
      break;
    }
    case "bitget": {
      const r = await new sdk.Bitget(
        { ...auth, apiPass: extra },
        network,
      ).spotCancelOrder({ symbol: pair, orderId: id });
      check(r.code === "00000" && r.data.orderId === id);
      break;
    }
  }
}
