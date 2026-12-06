/**
 * Pure revenue metrics over the normalized billing ledger (`billing_events` rows with an
 * `event_kind`). No database access here so the rules stay unit-testable.
 *
 * Conventions:
 * - All money is integer minor units (cents). Currencies are never summed together.
 * - Churn counts explicit cancellation events only. A subscription that silently lapses is not churn yet.
 * - Churn rate = subscriptions canceled in the window / (active now + canceled in the window).
 * - LTV = monthly ARPU / monthly churn rate, where monthly churn is the window rate rescaled to 30 days.
 */

const DAY_MS = 86_400_000;
const MONTH_PERIOD_MS = 35 * DAY_MS; // one billing period plus grace
const YEAR_PERIOD_MS = 400 * DAY_MS;

export interface LedgerRow {
  eventKind: string | null;
  subscriptionId: string | null;
  amountCents: number;
  currency: string;
  itemKey: string | null;
  createdAt: string;
}

export interface CurrencyMetrics {
  currency: string;
  windowDays: number;
  mrrMinor: number;
  activeSubscriptions: number;
  churnedSubscriptions: number;
  churnRatePercent: number | null;
  arpuMinor: number | null;
  ltvMinor: number | null;
  grossMinor: number;
  refundsMinor: number;
  refundCount: number;
  chargebacksMinor: number;
  chargebackCount: number;
  netRevenueMinor: number;
  failedPaymentCount: number;
  failedPaymentMinor: number;
  /** Subscriptions with a failed payment inside the grace period and no later success or cancel. */
  dunningSubscriptions: number;
  /** Monthly-equivalent value of those subscriptions' failed payments (part of MRR). */
  dunningMrrMinor: number;
  /** dunningMrrMinor + disputed amount in the window. Disputes are held until resolved, so this is exposure, not loss. */
  moneyAtRiskMinor: number;
}

interface SubscriptionState {
  currency: string;
  canceledAt: number | null;
  lastPaymentAt: number | null;
  lastAmountMinor: number;
  lastItemKey: string | null;
  failedAt: number | null;
  failedMinor: number;
  failedItemKey: string | null;
}

interface CurrencyAccumulator {
  grossMinor: number;
  refundsMinor: number;
  refundCount: number;
  chargebacksMinor: number;
  chargebackCount: number;
  failedPaymentCount: number;
  failedPaymentMinor: number;
}

function round(value: number): number {
  return Math.round(value);
}

/** SQLite CURRENT_TIMESTAMP ("YYYY-MM-DD HH:MM:SS") is UTC without a zone marker. */
function parseTimestamp(value: string): number {
  const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(value) ? `${value.replace(" ", "T")}Z` : value;
  return Date.parse(normalized);
}

function periodMsFor(itemKey: string | null): number {
  return itemKey === "sub_year" ? YEAR_PERIOD_MS : MONTH_PERIOD_MS;
}

function monthlyEquivalent(amountMinor: number, itemKey: string | null): number {
  return itemKey === "sub_year" ? round(amountMinor / 12) : amountMinor;
}

export function computeSubscriptionMetrics(
  rows: LedgerRow[],
  options: { now?: number; windowDays?: number } = {}
): CurrencyMetrics[] {
  const now = options.now ?? Date.now();
  const windowDays = Math.min(Math.max(Math.floor(options.windowDays ?? 30), 1), 365);
  const windowStart = now - windowDays * DAY_MS;

  const sorted = rows
    .map((row) => ({ ...row, t: parseTimestamp(row.createdAt) }))
    .filter((row) => Number.isFinite(row.t) && row.t <= now + DAY_MS)
    .sort((a, b) => a.t - b.t);

  const accumulators = new Map<string, CurrencyAccumulator>();
  const subscriptions = new Map<string, SubscriptionState>();
  const accumulatorFor = (currency: string): CurrencyAccumulator => {
    let acc = accumulators.get(currency);
    if (!acc) {
      acc = {
        grossMinor: 0,
        refundsMinor: 0,
        refundCount: 0,
        chargebacksMinor: 0,
        chargebackCount: 0,
        failedPaymentCount: 0,
        failedPaymentMinor: 0,
      };
      accumulators.set(currency, acc);
    }
    return acc;
  };

  for (const row of sorted) {
    const kind = row.eventKind;
    if (!kind) continue;
    const inWindow = row.t >= windowStart;
    const acc = accumulatorFor(row.currency);
    const amount = Math.max(0, row.amountCents);

    if (row.subscriptionId && (kind.startsWith("subscription_") || kind === "payment_failed")) {
      const state = subscriptions.get(row.subscriptionId) ?? {
        currency: row.currency,
        canceledAt: null,
        lastPaymentAt: null,
        lastAmountMinor: 0,
        lastItemKey: null,
        failedAt: null,
        failedMinor: 0,
        failedItemKey: null,
      };
      state.currency = row.currency;
      if (kind === "subscription_payment") {
        state.lastPaymentAt = row.t;
        state.lastAmountMinor = amount;
        state.lastItemKey = row.itemKey;
        state.canceledAt = null; // a payment after cancellation means the customer came back
        state.failedAt = null; // a successful payment ends dunning
      } else if (kind === "subscription_canceled") {
        state.canceledAt = row.t;
      } else if (kind === "payment_failed") {
        state.failedAt = row.t;
        state.failedMinor = amount;
        state.failedItemKey = row.itemKey;
      }
      subscriptions.set(row.subscriptionId, state);
    }

    if (!inWindow) continue;
    if (kind === "subscription_payment" || kind === "one_time_payment") {
      acc.grossMinor += amount;
    } else if (kind === "refund") {
      acc.refundsMinor += amount;
      acc.refundCount += 1;
    } else if (kind === "chargeback") {
      acc.chargebacksMinor += amount;
      acc.chargebackCount += 1;
    } else if (kind === "payment_failed") {
      acc.failedPaymentCount += 1;
      acc.failedPaymentMinor += amount;
    }
  }

  const activeByCurrency = new Map<string, { count: number; mrr: number }>();
  const churnedByCurrency = new Map<string, number>();
  const dunningByCurrency = new Map<string, { count: number; mrr: number }>();
  for (const state of subscriptions.values()) {
    const isActive =
      state.lastPaymentAt !== null &&
      state.canceledAt === null &&
      now - state.lastPaymentAt <= periodMsFor(state.lastItemKey);
    if (isActive) {
      const entry = activeByCurrency.get(state.currency) ?? { count: 0, mrr: 0 };
      entry.count += 1;
      entry.mrr += monthlyEquivalent(state.lastAmountMinor, state.lastItemKey);
      activeByCurrency.set(state.currency, entry);
    }
    const failedItemKey = state.failedItemKey ?? state.lastItemKey;
    const inDunning =
      state.failedAt !== null &&
      state.canceledAt === null &&
      now - state.failedAt <= periodMsFor(failedItemKey);
    if (inDunning) {
      const amount = state.failedMinor > 0 ? state.failedMinor : state.lastAmountMinor;
      const entry = dunningByCurrency.get(state.currency) ?? { count: 0, mrr: 0 };
      entry.count += 1;
      entry.mrr += monthlyEquivalent(amount, failedItemKey);
      dunningByCurrency.set(state.currency, entry);
    }
    if (state.canceledAt !== null && state.canceledAt >= windowStart && state.canceledAt <= now) {
      churnedByCurrency.set(state.currency, (churnedByCurrency.get(state.currency) ?? 0) + 1);
    }
  }

  const currencies = new Set<string>([
    ...accumulators.keys(),
    ...activeByCurrency.keys(),
    ...churnedByCurrency.keys(),
    ...dunningByCurrency.keys(),
  ]);

  return [...currencies]
    .sort()
    .map((currency) => {
      const acc = accumulators.get(currency) ?? accumulatorFor(currency);
      const active = activeByCurrency.get(currency) ?? { count: 0, mrr: 0 };
      const churned = churnedByCurrency.get(currency) ?? 0;
      const dunning = dunningByCurrency.get(currency) ?? { count: 0, mrr: 0 };
      const base = active.count + churned;
      const churnRate = base > 0 ? churned / base : null;
      const arpu = active.count > 0 ? round(active.mrr / active.count) : null;
      const monthlyChurn = churnRate !== null ? churnRate * (30 / windowDays) : null;
      const ltv = arpu !== null && monthlyChurn !== null && monthlyChurn > 0 ? round(arpu / monthlyChurn) : null;
      return {
        currency,
        windowDays,
        mrrMinor: active.mrr,
        activeSubscriptions: active.count,
        churnedSubscriptions: churned,
        churnRatePercent: churnRate === null ? null : Math.round(churnRate * 10_000) / 100,
        arpuMinor: arpu,
        ltvMinor: ltv,
        grossMinor: acc.grossMinor,
        refundsMinor: acc.refundsMinor,
        refundCount: acc.refundCount,
        chargebacksMinor: acc.chargebacksMinor,
        chargebackCount: acc.chargebackCount,
        netRevenueMinor: acc.grossMinor - acc.refundsMinor - acc.chargebacksMinor,
        failedPaymentCount: acc.failedPaymentCount,
        failedPaymentMinor: acc.failedPaymentMinor,
        dunningSubscriptions: dunning.count,
        dunningMrrMinor: dunning.mrr,
        moneyAtRiskMinor: dunning.mrr + acc.chargebacksMinor,
      };
    });
}
