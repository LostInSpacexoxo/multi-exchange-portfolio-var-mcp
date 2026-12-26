import { z } from "zod";
import { Decimal } from "decimal.js";
import { createHash, randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { homedir } from "node:os";
import { mkdirSync, existsSync } from "node:fs";
import type { DatabaseSync } from "node:sqlite";
import { credentials, order, orderPreview, place, revoke } from "./orders.js";
import { InputError, symbol, type Exchange } from "./schema.js";
import { fetchPortfolioMarketReturns } from "./market.js";

const confirmLive = z.boolean().default(false);
export const submitInput = z.strictObject({ order, confirmLive });
export const cancelInput = z.strictObject({ journalId: z.uuid(), confirmLive });
export const hardCaps = Object.freeze({
  orderUsd: 1000,
  sessionUsd: 5000,
  dayUsd: 10000,
  openOrders: 10,
});
export interface ExecutorOptions {
  live?: boolean;
  journalPath?: string;
  caps?: Partial<Record<keyof typeof hardCaps, number>>;
}
function account(keys: ReturnType<typeof credentials>) {
  return createHash("sha256").update(keys.apiKey).digest("hex");
}
function cents(value: Decimal) {
  return value.mul(100).ceil().toNumber();
}
export class GuardedExecutor {
  private readonly session = randomUUID();
  private readonly path: string;
  private readonly live: boolean;
  private readonly caps:
    typeof hardCaps | Required<NonNullable<ExecutorOptions["caps"]>>;
  constructor(options: ExecutorOptions = {}) {
    this.live = options.live === true;
    this.path =
      options.journalPath ?? join(homedir(), ".portfolio-var", "orders.sqlite");
    this.caps = { ...hardCaps, ...options.caps };
    for (const k of Object.keys(hardCaps) as (keyof typeof hardCaps)[]) {
      const value = this.caps[k];
      if (
        !(value > 0 && value <= hardCaps[k]) ||
        (k === "openOrders" && !Number.isInteger(value))
      )
        throw new InputError("Invalid cap " + k);
    }
  }
  private transaction<T>(fn: (db: DatabaseSync) => T) {
    mkdirSync(dirname(this.path), { recursive: true, mode: 0o700 });
    const { DatabaseSync } = createRequire(import.meta.url)(
      "node:sqlite",
    ) as typeof import("node:sqlite");
    const db = new DatabaseSync(this.path);
    try {
      db.exec(`PRAGMA busy_timeout=5000;
CREATE TABLE IF NOT EXISTS orders(
id TEXT PRIMARY KEY, session TEXT NOT NULL, day TEXT NOT NULL,
venue TEXT NOT NULL, pair TEXT NOT NULL, account TEXT NOT NULL,
cents INTEGER NOT NULL, state TEXT NOT NULL, venue_id TEXT);
BEGIN IMMEDIATE`);
      const result = fn(db);
      db.exec("COMMIT");
      return result;
    } finally {
      db.close();
    }
  }
  private reserve(
    id: string,
    exchange: Exchange,
    pair: string,
    owner: string,
    amount: number,
  ) {
    this.transaction((db) => {
      const day = new Date().toISOString().slice(0, 10);
      const totals = db
        .prepare(
          `SELECT
COALESCE(SUM(cents) FILTER (WHERE session=?),0) AS session,
COALESCE(SUM(cents) FILTER (WHERE day=?),0) AS daily,
COUNT(*) FILTER (WHERE state!='canceled') AS active FROM orders`,
        )
        .get(this.session, day) as Record<string, number>;
      if (totals.session + amount > this.caps.sessionUsd * 100)
        throw new InputError("Session cap exceeded");
      if (totals.daily + amount > this.caps.dayUsd * 100)
        throw new InputError("Daily cap exceeded");
      if (totals.active >= this.caps.openOrders)
        throw new InputError("Open order cap exceeded");
      db.prepare("INSERT INTO orders VALUES(?,?,?,?,?,?,?,'pending',NULL)").run(
        id,
        this.session,
        day,
        exchange,
        pair,
        owner,
        amount,
      );
    });
  }
  async submit(input: z.input<typeof submitInput>) {
    const { order: o, confirmLive } = submitInput.parse(input);
    const preview = orderPreview(o);
    const notional = new Decimal(o.quantity).mul(o.price);
    if (notional.gt(this.caps.orderUsd))
      throw new InputError("Per-order cap exceeded");
    if (!confirmLive)
      return { dryRun: true, preview, notionalUsd: notional.toNumber() };
    if (!this.live) throw new InputError("Live execution requires --live");
    const keys = credentials(o.exchange);
    const {
      series: [quote],
    } = await fetchPortfolioMarketReturns({
      markets: [{ exchange: o.exchange, asset: o.asset }],
      days: 2,
    });
    const { quantityStep, tickSize, minQuantity, minNotional } = quote.rules;
    if (
      new Decimal(o.quantity).mod(quantityStep).gt(0) ||
      new Decimal(o.price).mod(tickSize).gt(0) ||
      o.quantity < (minQuantity ?? 0) ||
      notional.lt(minNotional ?? 0)
    )
      throw new InputError("Order violates current venue rules");
    const amount = cents(
      Decimal.max(notional, new Decimal(quote.price).mul(o.quantity)),
    );
    if (amount > this.caps.orderUsd * 100)
      throw new InputError("Per-order cap exceeded at current price");
    const journalId = randomUUID();
    this.reserve(journalId, o.exchange, symbol(o), account(keys), amount);
    try {
      const orderId = await place(o, keys);
      this.transaction((db) =>
        db
          .prepare("UPDATE orders SET state='open',venue_id=? WHERE id=?")
          .run(orderId, journalId),
      );
      return { dryRun: false, journalId, orderId, notionalUsd: amount / 100 };
    } catch {
      throw new InputError(
        "Submission unconfirmed. Reconcile reservation " +
          journalId +
          " before retrying",
      );
    }
  }
  async cancel(input: z.input<typeof cancelInput>) {
    const { journalId, confirmLive } = cancelInput.parse(input);
    if (!existsSync(this.path)) throw new InputError("No owned open order");
    const record = this.transaction((db) => {
      const row = db
        .prepare("SELECT * FROM orders WHERE id=? AND state='open'")
        .get(journalId);
      if (!row) throw new InputError("No owned open order");
      if (confirmLive) {
        if (!this.live) throw new InputError("Live execution requires --live");
        const keys = credentials(row.venue as Exchange);
        if (row.account !== account(keys))
          throw new InputError("Order belongs to another account");
        db.prepare("UPDATE orders SET state='canceling' WHERE id=?").run(
          journalId,
        );
        return { row, keys };
      }
      return { row };
    });
    const { row, keys } = record;
    const summary = {
      journalId,
      exchange: String(row.venue),
      symbol: String(row.pair),
      orderId: String(row.venue_id),
    };
    if (!keys) return { dryRun: true, ...summary };
    try {
      await revoke(
        row.venue as Exchange,
        summary.symbol,
        summary.orderId,
        keys,
      );
      // Some venues only acknowledge receipt. Keep those slots reserved for reconciliation.
      const state = ["bybit", "okx", "bitget", "htx", "coinbase"].includes(
        summary.exchange,
      )
        ? "cancel_requested"
        : "canceled";
      this.transaction((db) =>
        db
          .prepare("UPDATE orders SET state=? WHERE id=?")
          .run(state, journalId),
      );
      return { dryRun: false, ...summary, state };
    } catch {
      this.transaction((db) =>
        db.prepare("UPDATE orders SET state='open' WHERE id=?").run(journalId),
      );
      throw new InputError(
        "Cancellation unconfirmed. Verify venue state before retrying",
      );
    }
  }
}
