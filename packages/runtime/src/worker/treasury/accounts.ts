import type { creditOutcome, readOutcome } from "@geomodforge/contracts";
import { treasuryName } from "../../shared/treasury-names.js";

type player = { key: string };
type sovereign = { id: string; cashAccountId: string; fundingNeedLiabilityAccountId: string };
type account = {
  id: string;
  closed: boolean;
  normal: string;
  ownerType: string;
  ownerId: string;
  countryKey: string;
  currencyCode: string;
  kind: string;
  balanceBn: number;
};
type entry = { accountId: string; debitBn?: number; creditBn?: number };
type receipt = {
  ok: boolean;
  amountBn: number;
  transaction?: {
    id: string;
    sequence: number;
    kind: string;
    refs: Record<string, unknown>;
    entries: entry[];
  };
};
type simulation = {
  campaignIntegrity?: { usedCheatIds?: string[] };
  finance?: { sequence?: number };
};
type posting = {
  kind: string;
  purposeId: string;
  refs: { modId: string; requestId: string };
};

export type ledger = {
  player(sim: simulation): player | null;
  sovereign(sim: simulation, country: player): sovereign | null;
  account(sim: simulation, country: player, id: string): account | null;
  budgetAccount(
    sim: simulation,
    country: player,
    kind: "revenue",
    purposeId: string,
  ): account | null;
  cashBalance(sim: simulation, country: player): number;
  fundingBalance(sim: simulation, country: player): number;
  toUnits(amountBn: number): number;
  fromUnits(units: number): number;
  withinBounds(amountBn: number): boolean;
  postCredit(sim: simulation, country: player, amountBn: number, options: posting): receipt;
};

const purposeId = "geomodforge";
const readFailed = { kind: "issue", reason: "read-failed" } as const;
const rejected = { kind: "issue", reason: "credit-rejected" } as const;
const unknown = { kind: "issue", reason: "outcome-unknown" } as const;

export function hasRulesMembership(simulation: simulation, modId: string) {
  const markers = simulation.campaignIntegrity?.usedCheatIds;
  return Array.isArray(markers) && markers.includes(`mod:${modId}`);
}

function units(native: ledger, amount: number) {
  if (!native.withinBounds(amount)) throw new Error("Treasury bounds");
  const value = native.toUnits(amount);
  if (!Number.isSafeInteger(value) || native.fromUnits(value) !== amount)
    throw new Error("Treasury units");
  return value;
}

export function creditUnits(native: ledger, amount: unknown) {
  if (typeof amount !== "number" || !Number.isFinite(amount) || amount <= 0) return;
  try {
    return units(native, amount);
  } catch {
    return;
  }
}

function validAccount(
  account: account | null,
  sovereign: sovereign,
  country: player,
  kind: string,
  normal: string,
): account is account {
  return (
    !!account &&
    !account.closed &&
    account.kind === kind &&
    account.normal === normal &&
    account.ownerType === "treasury" &&
    account.ownerId === sovereign.id &&
    account.countryKey === country.key &&
    !!account.currencyCode
  );
}

function cashAccount(native: ledger, sim: simulation) {
  const country = native.player(sim);
  if (!country) return;
  const sovereign = native.sovereign(sim, country);
  if (!sovereign) return;
  const cash = native.account(sim, country, sovereign.cashAccountId);
  if (!validAccount(cash, sovereign, country, "treasury_cash", "debit")) return;
  return { country, sovereign, cash };
}

export function readCash(native: ledger, sim: simulation): readOutcome {
  try {
    const state = cashAccount(native, sim);
    if (!state) return readFailed;
    const balanceBn = native.cashBalance(sim, state.country);
    units(native, balanceBn);
    return { kind: "ok", value: { balanceBn } };
  } catch {
    return readFailed;
  }
}

function creditState(native: ledger, sim: simulation, amountUnits: number) {
  const state = cashAccount(native, sim);
  if (!state) return;
  const { country, sovereign, cash } = state;
  const revenue = native.budgetAccount(sim, country, "revenue", purposeId);
  const funding = native.account(sim, country, sovereign.fundingNeedLiabilityAccountId);
  if (
    !validAccount(revenue, sovereign, country, "treasury_revenue", "credit") ||
    !validAccount(funding, sovereign, country, "treasury_funding_need", "credit") ||
    cash.currencyCode !== revenue.currencyCode ||
    cash.currencyCode !== funding.currencyCode ||
    new Set([cash.id, revenue.id, funding.id]).size !== 3
  )
    return;
  units(native, native.fundingBalance(sim, country));
  const beforeBn = native.cashBalance(sim, country);
  const cashAfter = units(native, beforeBn) + amountUnits;
  const revenueAfter = units(native, revenue.balanceBn) + amountUnits;
  if (
    units(native, native.fromUnits(cashAfter)) !== cashAfter ||
    units(native, native.fromUnits(revenueAfter)) !== revenueAfter
  )
    return;
  return { country, cash, revenue, beforeBn, cashAfter, revenueAfter };
}

function confirmed(
  native: ledger,
  receipt: NonNullable<receipt["transaction"]>,
  cash: account,
  revenue: account,
  amountUnits: number,
) {
  let debit = 0;
  let credit = 0;
  let cashEntries = 0;
  let revenueEntries = 0;
  for (const entry of receipt.entries) {
    const d = units(native, entry.debitBn ?? 0);
    const c = units(native, entry.creditBn ?? 0);
    if (d > 0 === c > 0) return false;
    debit += d;
    credit += c;
    if (entry.accountId === cash.id) {
      if (d !== amountUnits || c !== 0) return false;
      cashEntries++;
    }
    if (entry.accountId === revenue.id) {
      if (c !== amountUnits || d !== 0) return false;
      revenueEntries++;
    }
  }
  return (
    cashEntries === 1 &&
    revenueEntries === 1 &&
    Number.isSafeInteger(debit) &&
    Number.isSafeInteger(credit) &&
    debit === credit
  );
}

export function creditCash(
  native: ledger,
  sim: simulation,
  amountUnits: number,
  modId: string,
  requestId: string,
): creditOutcome {
  let state: ReturnType<typeof creditState>;
  try {
    state = creditState(native, sim, amountUnits);
  } catch {
    return rejected;
  }
  if (!state) return rejected;
  const { country, cash, revenue, beforeBn, cashAfter, revenueAfter } = state;
  const sequence = sim.finance?.sequence;
  if (!Number.isSafeInteger(sequence) || !hasRulesMembership(sim, modId)) return rejected;
  try {
    const kind = treasuryName("credit");
    const amountBn = native.fromUnits(amountUnits);
    const result = native.postCredit(sim, country, amountBn, {
      purposeId,
      kind,
      refs: { modId, requestId },
    });
    if (
      result.ok === false &&
      !result.transaction &&
      result.amountBn === 0 &&
      sim.finance?.sequence === sequence
    )
      return rejected;
    const transaction = result.transaction;
    const afterBn = native.cashBalance(sim, country);
    const afterRevenue = native.budgetAccount(sim, country, "revenue", purposeId);
    if (
      result.ok !== true ||
      !transaction?.id ||
      result.amountBn !== amountBn ||
      transaction.kind !== kind ||
      transaction.refs.countryKey !== country.key ||
      transaction.refs.purposeId !== purposeId ||
      transaction.refs.modId !== modId ||
      transaction.refs.requestId !== requestId ||
      transaction.sequence !== Number(sequence) + 1 ||
      sim.finance?.sequence !== transaction.sequence ||
      !confirmed(native, transaction, cash, revenue, amountUnits) ||
      units(native, afterBn) !== cashAfter ||
      !afterRevenue ||
      afterRevenue.id !== revenue.id ||
      units(native, afterRevenue.balanceBn) !== revenueAfter
    )
      return unknown;
    return { kind: "ok", value: { beforeBn, afterBn } };
  } catch {
    return unknown;
  }
}
