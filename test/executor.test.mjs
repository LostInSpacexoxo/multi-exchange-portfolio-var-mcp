import { test, after } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import nock from "nock";
import { GuardedExecutor, venues } from "../dist/index.js";

const dir = mkdtempSync(join(tmpdir(), "portfolio-execution-"));
const options = (caps = {}) => ({
  journalPath: join(dir, randomUUID()),
  live: true,
  caps,
});
const request = (exchange = "binance") => ({
  order: { exchange, asset: "BTC", quantity: 0.01, price: 50000, side: "sell" },
  confirmLive: true,
});
nock.disableNetConnect();
after(() => {
  nock.cleanAll();
  nock.enableNetConnect();
  rmSync(dir, { recursive: true });
});
const day = 86400000;
const end = Math.floor(Date.now() / day) * day;
const times = [3, 2, 1].map((n) => end - n * day);
const price = "50000";
const bars = times.map((t) => [t, price, price, price, price, "1", "1", "1"]);
const meta = { universe: [{ name: "BTC", szDecimals: 5 }] };
const responses = {
  "/api/v4/spot/orders/123": { id: "123", status: "cancelled" },
  "/api/v1/hf/orders/sync/123": { code: "200000", data: { orderId: "123" } },
  "/api/v3/brokerage/orders/batch_cancel": {
    results: [{ success: true, order_id: "123" }],
  },
  "/0/private/CancelOrder": { error: [], result: { count: 1 } },
  "/v1/order/orders/123/submitcancel": { status: "ok", data: "123" },
  "/v5/order/cancel": { retCode: 0, result: { orderId: "123" } },
  "/api/v5/trade/cancel-order": {
    code: "0",
    msg: "",
    data: [{ sCode: "0", ordId: "123" }],
  },
  "/api/v2/spot/trade/cancel-order": {
    code: "00000",
    data: { orderId: "123" },
  },
  "/api/v4/spot/candlesticks": times.map((t) => [
    t / 1000,
    "1",
    price,
    price,
    price,
    price,
    "1",
    true,
  ]),
  "/api/v4/spot/tickers": [{ last: price }],
  "/api/v4/spot/currency_pairs/BTC_USDT": { precision: 2, amount_precision: 5 },
  "/api/v4/spot/orders": { id: "123" },
  "/api/v1/market/candles": {
    code: "200000",
    data: times.map((t) => [t / 1000, price, price, price, price, "1", "1"]),
  },
  "/api/v1/market/orderbook/level1": { code: "200000", data: { price } },
  "/api/v2/symbols/BTC-USDT": {
    code: "200000",
    data: { baseIncrement: ".00001", priceIncrement: ".01" },
  },
  "/api/v1/hf/orders": { code: "200000", data: { orderId: "123" } },
  "/products/BTC-USD": { quote_increment: ".01", base_increment: ".00001" },
  "/products/BTC-USD/candles": times.map((t) => [
    t / 1000,
    price,
    price,
    price,
    price,
    1,
  ]),
  "/products/BTC-USD/ticker": { price },
  "/api/v3/brokerage/orders": {
    success: true,
    success_response: { order_id: "123" },
  },
  "/0/public/OHLC": {
    error: [],
    result: {
      XXBTZUSD: times.map((t) => [
        t / 1000,
        price,
        price,
        price,
        price,
        price,
        "1",
        1,
      ]),
    },
  },
  "/0/public/Ticker": { error: [], result: { XXBTZUSD: { c: [price] } } },
  "/0/public/AssetPairs": {
    error: [],
    result: { XXBTZUSD: { pair_decimals: 2, lot_decimals: 5 } },
  },
  "/0/private/AddOrder": { error: [], result: { txid: ["123"] } },
  "/market/history/kline": {
    status: "ok",
    data: Array.from({ length: 72 }, (_, i) => ({
      id: end / 1000 - (i + 1) * 3600,
      open: 50000,
      close: 50000,
      high: 50000,
      low: 50000,
      amount: 1,
    })),
  },
  "/market/detail/merged": { status: "ok", tick: { close: 50000 } },
  "/v1/settings/common/market-symbols": {
    status: "ok",
    data: [{ symbol: "btcusdt", pp: 2, ap: 5 }],
  },
  "/v1/order/orders/place": { status: "ok", data: "123" },
  "/api/v3/klines": bars,
  "/api/v3/ticker/price": { price },
  "/api/v3/exchangeInfo": {
    symbols: [
      {
        filters: [
          { filterType: "LOT_SIZE", stepSize: ".00001" },
          { filterType: "PRICE_FILTER", tickSize: ".01" },
        ],
      },
    ],
  },
  "/api/v3/order": { orderId: 123 },
  "/v5/market/kline": { retCode: 0, result: { list: bars } },
  "/v5/market/tickers": {
    retCode: 0,
    result: { list: [{ lastPrice: price }] },
  },
  "/v5/market/instruments-info": {
    retCode: 0,
    result: {
      list: [
        {
          priceFilter: { tickSize: ".01" },
          lotSizeFilter: { basePrecision: ".00001" },
        },
      ],
    },
  },
  "/v5/order/create": { retCode: 0, result: { orderId: "123" } },
  "/api/v5/market/candles": { code: "0", msg: "", data: bars },
  "/api/v5/market/ticker": { code: "0", msg: "", data: [{ last: price }] },
  "/api/v5/public/instruments": {
    code: "0",
    msg: "",
    data: [{ tickSz: ".01", lotSz: ".00001" }],
  },
  "/api/v5/trade/order": {
    code: "0",
    msg: "",
    data: [{ sCode: "0", ordId: "123" }],
  },
  "/api/v2/spot/market/candles": { code: "00000", data: bars },
  "/api/v2/spot/market/tickers": { code: "00000", data: [{ lastPr: price }] },
  "/api/v2/spot/public/symbols": {
    code: "00000",
    data: [{ pricePrecision: "2", quantityPrecision: "5" }],
  },
  "/api/v2/spot/trade/place-order": { code: "00000", data: { orderId: "123" } },
};
const info = {
  meta,
  allPerpMetas: [meta],
  perpDexs: [null],
  spotMeta: { tokens: [], universe: [] },
  allMids: { BTC: price },
  candleSnapshot: times.map((t) => ({
    t,
    o: price,
    h: price,
    l: price,
    c: price,
    v: "1",
  })),
  userRole: { role: "user" },
  maxBuilderFee: 100,
};
const captured = [];
async function mock(req) {
  const uri = req.url,
    raw = await req.text();
  const body = raw.startsWith("{")
    ? JSON.parse(raw)
    : Object.fromEntries(new URLSearchParams(raw));
  const { pathname, searchParams } = new URL(uri, "https://mock.invalid");
  if (pathname === "/info") return [200, info[body.type]];
  if (pathname === "/v1/settings/common/market-symbols")
    assert.ok(!searchParams.has("symbols"));
  if (req.method !== "GET")
    captured.push({
      headers: Object.fromEntries(req.headers),
      body,
      searchParams,
    });
  if (pathname === "/exchange" && body.action.type === "cancel")
    return [
      200,
      {
        status: "ok",
        response: { type: "cancel", data: { statuses: ["success"] } },
      },
    ];
  if (pathname === "/exchange")
    return [
      200,
      {
        status: "ok",
        response: {
          type: "order",
          data: { statuses: [{ resting: { oid: 123 } }] },
        },
      },
    ];
  if (!responses[pathname]) console.error("Unmocked route", pathname);
  return [200, responses[pathname] ?? {}];
}
for (const verb of ["get", "post", "delete"])
  nock(/https:\/\/.*/)
    .persist()
    [verb](/.*/)
    .reply(mock);
for (const v of venues)
  for (const key of v.requiredEnv) delete process.env[key];
test("fail closed without flags or environment, no ownership by id alone", async () => {
  const ex = new GuardedExecutor(options());
  const { order } = request();
  assert.ok((await ex.submit({ order })).dryRun);
  await assert.rejects(new GuardedExecutor().submit(request()), /--live/);
  await assert.rejects(ex.submit(request()), /BINANCE_API_KEY/);
  await assert.rejects(
    ex.submit({ order: { ...order, quantity: 1 } }),
    /Per-order/,
  );
  await assert.rejects(ex.cancel({ journalId: randomUUID() }), /owned/);
  assert.equal(captured.length, 0);
});
for (const { exchange, requiredEnv } of venues)
  test("signed " + exchange + " order retains SDK attribution", async () => {
    for (const key of requiredEnv)
      process.env[key] = randomBytes(32).toString("base64");
    if (exchange === "coinbase")
      process.env.COINBASE_API_SECRET = generateKeyPairSync("ec", {
        namedCurve: "P-256",
      }).privateKey.export({ type: "sec1", format: "pem" });
    if (exchange === "hyperliquid")
      process.env.HYPERLIQUID_PRIVATE_KEY =
        "0x" + randomBytes(32).toString("hex");
    captured.length = 0;
    const ex = new GuardedExecutor(options());
    const result = await ex.submit(request(exchange));
    assert.equal(result.orderId, "123");
    const { headers: h, body: b, searchParams: q } = captured.at(-1);
    switch (exchange) {
      case "gateio":
        assert.ok(h.sign);
        assert.equal(h["x-gate-channel-id"], "gateapinode");
        break;
      case "kucoin":
        assert.ok(h["kc-api-sign"] && h["kc-api-partner-sign"]);
        assert.equal(h["kc-api-partner"], "NODESDK");
        break;
      case "coinbase":
        assert.ok(h.authorization);
        assert.match(b.client_order_id, /^cbnode/);
        break;
      case "hyperliquid": {
        const action = captured.find(
          (c) => c.body.action.type === "order",
        ).body;
        assert.ok(action.signature.r);
        assert.deepEqual(action.action.builder, {
          b: "0x72f1ad41b790228c4bc4c08eb1e007bf6e4448c2",
          f: 100,
        });
        assert.ok(captured.some((c) => c.body.action.code === "SIEBLY"));
        break;
      }
      case "kraken":
        assert.ok(h["api-sign"]);
        assert.equal(b.broker, "AA56 N84G TOOP ELJQ");
        break;
      case "htx":
        assert.ok(q.has("Signature"));
        assert.equal(b.channel_code, "AA8568bd0c");
        break;
      case "binance":
        assert.ok(q.has("signature"));
        assert.match(q.get("newClientOrderId"), /^x-C5MUFJUJ/);
        break;
      case "bybit":
        assert.ok(h["x-bapi-sign"]);
        assert.equal(h["x-referer"], "bybitapinode");
        break;
      case "okx":
        assert.ok(h["ok-access-sign"]);
        assert.equal(b.tag, "159881cb7207BCDE");
        break;
      case "bitget":
        assert.ok(h["access-sign"]);
        assert.equal(h["x-channel-api-code"], "hbnni");
        break;
    }
    const cancel = { journalId: result.journalId, confirmLive: true };
    const canceled = await ex.cancel(cancel);
    assert.equal(canceled.orderId, result.orderId);
    assert.equal(canceled.dryRun, false);
    await assert.rejects(ex.cancel(cancel), /owned/);
  });
function mockBinanceAccount() {
  process.env.BINANCE_API_KEY = randomUUID();
  process.env.BINANCE_API_SECRET = randomUUID();
}
test("daily and open caps survive restart, concurrent submits reserve before sending", async () => {
  mockBinanceAccount();
  const opts = options({ openOrders: 1, dayUsd: 750 });
  const ex = new GuardedExecutor(opts);
  const { journalId } = await ex.submit(request());
  const again = new GuardedExecutor(opts);
  await assert.rejects(again.submit(request()), /Daily/);
  const small = request();
  small.order.quantity = 0.001;
  await assert.rejects(again.submit(small), /Open order/);
  const cancel = { journalId, confirmLive: true };
  assert.equal((await again.cancel({ journalId })).dryRun, true);
  await assert.rejects(
    new GuardedExecutor({ ...opts, live: false }).cancel(cancel),
    /--live/,
  );
  const original = process.env.BINANCE_API_KEY;
  process.env.BINANCE_API_KEY = randomUUID();
  await assert.rejects(again.cancel(cancel), /another account/);
  process.env.BINANCE_API_KEY = original;
  assert.equal((await again.cancel(cancel)).state, "canceled");
  await assert.rejects(ex.cancel(cancel), /owned/);
  await assert.rejects(ex.submit(request()), /Daily/);
  const two = new GuardedExecutor(options({ sessionUsd: 500 }));
  const results = await Promise.allSettled([
    two.submit(request()),
    two.submit(request()),
  ]);
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  assert.match(
    results.find((r) => r.status === "rejected").reason.message,
    /Session/,
  );
});
test("current price caps low limit sell, missing venue id retains reservation", async () => {
  mockBinanceAccount();
  const ex = new GuardedExecutor(options({ openOrders: 1 }));
  const low = request();
  low.order.price = 1;
  low.order.quantity = 1;
  await assert.rejects(ex.submit(low), /current price/);
  const path = "/api/v3/order";
  const original = responses[path];
  responses[path] = {};
  try {
    await assert.rejects(ex.submit(request()), /unconfirmed/);
  } finally {
    responses[path] = original;
  }
  await assert.rejects(ex.submit(request()), /Open order/);
});
test("immediate fill is recorded without consuming an open slot", async () => {
  mockBinanceAccount();
  const ex = new GuardedExecutor(options({ openOrders: 1 }));
  const path = "/api/v3/order";
  const original = responses[path];
  responses[path] = { orderId: 123, status: "FILLED" };
  try {
    const filled = await ex.submit(request());
    assert.equal(filled.state, "filled");
    await assert.rejects(
      ex.cancel({ journalId: filled.journalId, confirmLive: true }),
      /owned/,
    );
  } finally {
    responses[path] = original;
  }
  assert.equal((await ex.submit(request())).state, "open");
});
