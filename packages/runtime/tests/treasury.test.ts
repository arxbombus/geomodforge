import { expect, test, vi } from "vitest";
import { treasuryResponse } from "../src/renderer/session/treasury-reply.js";
import {
  decodeTreasuryCommandArgs,
  encodeTreasuryCommandArgs,
} from "../src/shared/treasury-command-args.js";
import type { ledger } from "../src/worker/treasury/accounts.js";
import { treasuryCommands } from "../src/worker/treasury/command.js";

function fixture() {
  const record = { id: "utility", version: "1.0.0", failed: null, phase: "idle" };
  const connectionId = "640ddd78-68df-4f1b-bf91-324816808d74";
  const key = { connectionId, sessionId: "22", sessionEpoch: 1 };
  const grant = {
    modId: record.id,
    modVersion: record.version,
    capability: "treasury" as const,
    connectionId,
  };
  const sim = { finance: { sequence: 17 }, campaignIntegrity: { usedCheatIds: [] as string[] } };
  const country = { key: "player" };
  const sovereign = {
    id: "state",
    cashAccountId: "cash",
    fundingNeedLiabilityAccountId: "funding",
  };
  const common = {
    closed: false,
    ownerType: "sovereign" as const,
    ownerId: "state",
    countryKey: "player",
    currencyCode: "USD",
  };
  const cash = {
    ...common,
    id: "cash",
    kind: "cash" as const,
    normal: "debit" as const,
    balanceBn: 1,
  };
  const revenue = {
    ...common,
    id: "revenue",
    kind: "revenue" as const,
    normal: "credit" as const,
    balanceBn: 3,
  };
  const funding = {
    ...common,
    id: "funding",
    kind: "funding" as const,
    normal: "credit" as const,
    balanceBn: 0,
  };
  const post = vi.fn<ledger["postCredit"]>((_, __, amountBn, { kind, purposeId, refs }) => {
    cash.balanceBn += amountBn;
    revenue.balanceBn += amountBn;
    return {
      ok: true,
      amountBn,
      transaction: {
        id: "tx:18",
        sequence: ++sim.finance.sequence,
        kind,
        refs: { countryKey: country.key, purposeId, ...refs },
        entries: [
          { accountId: "cash", debitBn: amountBn },
          { accountId: "revenue", creditBn: amountBn },
          { accountId: "deposit-liability", debitBn: amountBn },
          { accountId: "reserve", creditBn: amountBn },
        ],
      },
    };
  });
  const native: ledger = {
    currentPlayer: () => country,
    sovereignAccounts: () => sovereign,
    lookupAccount: (_, __, id) => (id === "cash" ? cash : id === "funding" ? funding : null),
    revenueAccount: () => revenue,
    sequence: () => sim.finance.sequence,
    hasRulesMembership: (_, id) => sim.campaignIntegrity.usedCheatIds.includes(`mod:${id}`),
    cashBalance: () => cash.balanceBn,
    fundingBalance: () => funding.balanceBn,
    toUnits: (amount) => Math.round(amount * 1e8),
    fromUnits: (units) => units / 1e8,
    withinBounds: (amount) => Number.isFinite(amount) && amount >= 0 && amount <= 2 ** 26,
    postCredit: post,
  };
  const commands = treasuryCommands(
    (_, owner) => (owner === record ? grant : undefined),
    () => key,
  );
  const { geomodforgeTreasury: facet } = commands.facet(sim, record);
  if (!facet) throw new Error("Missing facet");
  const stamp = [connectionId, "22", 1, "request"];
  const early = (operation: "read" | "credit", args: unknown[], owner = record) =>
    commands.preflight(
      sim,
      owner,
      `geomodforge_treasury_${operation}`,
      operation === "credit",
      args,
      native,
    );
  function dispatch(operation: "read" | "credit", args: unknown[]) {
    const result = early(operation, args);
    const name = `geomodforge_treasury_${operation}`;
    let outer = result?.reply;
    if (!outer) {
      if (!facet) throw new Error("Expected treasury facet");
      record.phase = "command";
      try {
        const reply = commands.invoke(record, result?.call, () => facet[operation](args));
        outer = {
          ok: true,
          code: "mod.command",
          data: { modId: record.id, name, text: null, json: JSON.stringify(reply) },
        };
      } finally {
        record.phase = "idle";
      }
    }
    const identity = { owner: { modId: record.id, campaign: key }, requestId: "request" };
    const matched = treasuryResponse(
      outer,
      operation === "credit"
        ? { ...identity, operation, amountBn: Number(args[4]) }
        : { ...identity, operation },
      name,
    );
    return matched.kind === "matched" ? matched.reply : undefined;
  }
  return { dispatch, early, post, stamp, sim, cash, revenue, funding, facet };
}

test("reads without posting and rejects unmarked, stale and malformed credit before invocation", () => {
  const { dispatch, early, post, stamp, facet } = fixture();
  expect(() => facet.read(stamp)).toThrow("outside the current command scope");
  expect(dispatch("read", stamp)?.outcome).toEqual({ kind: "ok", value: { balanceBn: 1 } });
  expect(dispatch("credit", [...stamp, 1])?.outcome).toEqual({
    kind: "issue",
    reason: "credit-rejected",
  });
  for (const amount of [0, -1, 1e-9, Infinity, 2 ** 26 + 1, "1"])
    expect(dispatch("credit", [...stamp, amount])?.outcome).toEqual({
      kind: "issue",
      reason: "invalid-amount",
    });
  expect(early("read", ["foreign", ...stamp.slice(1)])?.reply?.ok).toBe(false);
  expect(early("credit", stamp)?.reply?.ok).toBe(false);
  expect(post).not.toHaveBeenCalled();
});

test("checks membership at capacity and confirms one balanced attributed expanded receipt", () => {
  const { dispatch, post, stamp, sim } = fixture();
  sim.campaignIntegrity.usedCheatIds = Array.from({ length: 64 }, (_, index) => `peer:${index}`);
  expect(dispatch("credit", [...stamp, 1])?.outcome).toEqual({
    kind: "issue",
    reason: "credit-rejected",
  });
  sim.campaignIntegrity.usedCheatIds[63] = "mod:utility";
  expect(dispatch("credit", [...stamp, 1])?.outcome).toEqual({
    kind: "ok",
    value: { beforeBn: 1, afterBn: 2 },
  });
  expect(post).toHaveBeenCalledExactlyOnceWith(sim, { key: "player" }, 1, {
    kind: "geomodforge_treasury_credit",
    purposeId: "geomodforge",
    refs: { modId: "utility", requestId: "request" },
  });
});

test("rejects bad funding and headroom before posting, and distinguishes native refusal from uncertainty", () => {
  const { dispatch, post, stamp, sim, revenue, funding } = fixture();
  sim.campaignIntegrity.usedCheatIds.push("mod:utility");
  funding.closed = true;
  expect(dispatch("credit", [...stamp, 1])?.outcome).toEqual({
    kind: "issue",
    reason: "credit-rejected",
  });
  funding.closed = false;
  revenue.balanceBn = 2 ** 26;
  expect(dispatch("credit", [...stamp, 1])?.outcome).toEqual({
    kind: "issue",
    reason: "credit-rejected",
  });
  expect(post).not.toHaveBeenCalled();
  revenue.balanceBn = 3;
  post.mockReturnValueOnce({ ok: false, amountBn: 0 });
  expect(dispatch("credit", [...stamp, 1])?.outcome).toEqual({
    kind: "issue",
    reason: "credit-rejected",
  });
  post.mockImplementationOnce(() => {
    throw new Error("posting may have started");
  });
  expect(dispatch("credit", [...stamp, 1])?.outcome).toEqual({
    kind: "issue",
    reason: "outcome-unknown",
  });
  expect(post).toHaveBeenCalledTimes(2);
});

test("the private command codec agrees with independent native wire fixtures", () => {
  const key = { connectionId: "worker-connection", sessionId: "7", sessionEpoch: 3 };
  const identity = { owner: { modId: "utility", campaign: key }, requestId: "request" };
  const read = ["worker-connection", "7", 3, "request"];
  const credit = ["worker-connection", "7", 3, "request", 0.25];
  expect(encodeTreasuryCommandArgs({ ...identity, operation: "read" })).toEqual(read);
  expect(encodeTreasuryCommandArgs({ ...identity, operation: "credit", amountBn: 0.25 })).toEqual(
    credit,
  );
  expect(decodeTreasuryCommandArgs(read, "read", key)).toEqual({
    args: read,
    requestId: "request",
    amountBn: undefined,
  });
  expect(decodeTreasuryCommandArgs(credit, "credit", key)).toEqual({
    args: credit,
    requestId: "request",
    amountBn: 0.25,
  });
  for (const malformed of [
    null,
    ["worker-connection", "7", 3],
    ["worker-connection", 7, 3, "request"],
    ["worker-connection", "7", "request", 3],
    credit,
  ])
    expect(decodeTreasuryCommandArgs(malformed, "read", key)).toBeUndefined();
  const invalidAmount = ["worker-connection", "7", 3, "request", "0.25"];
  expect(decodeTreasuryCommandArgs(invalidAmount, "credit", key)).toEqual({
    args: invalidAmount,
    requestId: "request",
    amountBn: undefined,
  });
});

test.each(["misattributed receipt", "unbalanced receipt", "wrong reread delta"])(
  "%s leaves the outcome unknown after one post",
  (fault) => {
    const { dispatch, post, stamp, sim, cash } = fixture();
    sim.campaignIntegrity.usedCheatIds.push("mod:utility");
    const postCredit = post.getMockImplementation();
    if (!postCredit) throw new Error("Expected native posting fixture");
    post.mockImplementationOnce((...args) => {
      const result = postCredit(...args);
      if (!result.transaction) throw new Error("Expected fixture transaction");
      if (fault === "misattributed receipt") result.transaction.refs.requestId = "foreign";
      if (fault === "unbalanced receipt")
        result.transaction.entries.push({ accountId: "reserve", debitBn: 1 });
      if (fault === "wrong reread delta") cash.balanceBn += 1;
      return result;
    });
    expect(dispatch("credit", [...stamp, 1])?.outcome).toEqual({
      kind: "issue",
      reason: "outcome-unknown",
    });
    expect(post).toHaveBeenCalledOnce();
  },
);
