import type { creditOutcome, readOutcome } from "@geomodforge/contracts";
import { treasuryAccount, treasuryCommand, treasuryOutcome } from "@geomodforge/contracts";

type player = { key: string };
type sovereign = { id: string; cashAccountId: string; fundingNeedLiabilityAccountId: string };
type account = {
  id: string;
  closed: boolean;
  normal: treasuryAccount["normal"] | undefined;
  ownerType: treasuryAccount["ownerType"] | undefined;
  ownerId: string;
  countryKey: string;
  currencyCode: string;
  kind: treasuryAccount["kind"] | undefined;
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
type simulation = object;
type posting = {
  kind: string;
  purposeId: string;
  refs: { modId: string; requestId: string };
};

export type ledger = {
  currentPlayer(sim: simulation): player | null;
  sovereignAccounts(sim: simulation, country: player): sovereign | null;
  lookupAccount(sim: simulation, country: player, id: string): account | null;
  revenueAccount(sim: simulation, country: player, purposeId: string): account | null;
  sequence(sim: simulation): number | undefined;
  hasRulesMembership(sim: simulation, modId: string): boolean;
  cashBalance(sim: simulation, country: player): number;
  fundingBalance(sim: simulation, country: player): number;
  toUnits(amountBn: number): number;
  fromUnits(units: number): number;
  withinBounds(amountBn: number): boolean;
  postCredit(sim: simulation, country: player, amountBn: number, options: posting): receipt;
};

const purposeId = "geomodforge";
const readFailed = { kind: treasuryOutcome.issue, reason: treasuryOutcome.readFailed } as const;
const rejected = { kind: treasuryOutcome.issue, reason: treasuryOutcome.creditRejected } as const;
const unknown = { kind: treasuryOutcome.issue, reason: treasuryOutcome.outcomeUnknown } as const;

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
  kind: treasuryAccount["kind"],
  normal: treasuryAccount["normal"],
): account is account {
  return (
    !!account &&
    !account.closed &&
    account.kind === kind &&
    account.normal === normal &&
    account.ownerType === treasuryAccount.ownerType.sovereign &&
    account.ownerId === sovereign.id &&
    account.countryKey === country.key &&
    !!account.currencyCode
  );
}

function cashAccount(native: ledger, sim: simulation) {
  const country = native.currentPlayer(sim);
  if (!country) return;
  const sovereign = native.sovereignAccounts(sim, country);
  if (!sovereign) return;
  const cash = native.lookupAccount(sim, country, sovereign.cashAccountId);
  if (
    !validAccount(cash, sovereign, country, treasuryAccount.kind.cash, treasuryAccount.normal.debit)
  )
    return;
  return { country, sovereign, cash };
}

export function readCash(native: ledger, sim: simulation): readOutcome {
  try {
    const state = cashAccount(native, sim);
    if (!state) return readFailed;
    const balanceBn = native.cashBalance(sim, state.country);
    units(native, balanceBn);
    return { kind: treasuryOutcome.ok, value: { balanceBn } };
  } catch {
    return readFailed;
  }
}

function creditState(native: ledger, sim: simulation, amountUnits: number) {
  const state = cashAccount(native, sim);
  if (!state) return;
  const { country, sovereign, cash } = state;
  const revenue = native.revenueAccount(sim, country, purposeId);
  const funding = native.lookupAccount(sim, country, sovereign.fundingNeedLiabilityAccountId);
  if (
    !validAccount(
      revenue,
      sovereign,
      country,
      treasuryAccount.kind.revenue,
      treasuryAccount.normal.credit,
    ) ||
    !validAccount(
      funding,
      sovereign,
      country,
      treasuryAccount.kind.funding,
      treasuryAccount.normal.credit,
    ) ||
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
  const sequence = native.sequence(sim);
  if (!Number.isSafeInteger(sequence) || !native.hasRulesMembership(sim, modId)) return rejected;
  try {
    const kind = treasuryCommand.credit;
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
      native.sequence(sim) === sequence
    )
      return rejected;
    const transaction = result.transaction;
    const afterBn = native.cashBalance(sim, country);
    const afterRevenue = native.revenueAccount(sim, country, purposeId);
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
      native.sequence(sim) !== transaction.sequence ||
      !confirmed(native, transaction, cash, revenue, amountUnits) ||
      units(native, afterBn) !== cashAfter ||
      !afterRevenue ||
      afterRevenue.id !== revenue.id ||
      units(native, afterRevenue.balanceBn) !== revenueAfter
    )
      return unknown;
    return { kind: treasuryOutcome.ok, value: { beforeBn, afterBn } };
  } catch {
    return unknown;
  }
}
