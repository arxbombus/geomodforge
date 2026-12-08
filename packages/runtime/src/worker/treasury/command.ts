import type { campaignKey, treasuryReply } from "@geomodforge/contracts";
import type { launchGrant } from "../../shared/launch-grant.js";
import type { nativeWorkerRecord } from "../../shared/native-worker-record.js";
import { decodeTreasuryCommandArgs } from "../../shared/treasury-command-args.js";
import { treasuryCommandCode, treasuryName } from "../../shared/treasury-names.js";
import { creditCash, creditUnits, hasRulesMembership, type ledger, readCash } from "./accounts.js";

type simulation = Parameters<typeof hasRulesMembership>[0];
type operation = treasuryReply["operation"];
type invocation = {
  native: ledger;
  operation: operation;
  key: campaignKey;
  args: unknown[];
  requestId: string;
  amountUnits?: number;
};

function refusal(record: nativeWorkerRecord, name: string) {
  return { ok: false, code: treasuryCommandCode.refused, data: { modId: record.id, name } };
}

function reject(
  record: nativeWorkerRecord,
  name: string,
  key: campaignKey,
  requestId: string,
  reason: "invalid-amount" | "credit-rejected",
) {
  const reply: treasuryReply = {
    owner: { modId: record.id, campaign: key },
    operation: "credit",
    requestId,
    outcome: { kind: "issue", reason },
  };
  return {
    ok: true,
    code: treasuryCommandCode.completed,
    data: { modId: record.id, name, text: null, json: JSON.stringify(reply) },
  };
}

export function treasuryCommands(
  grantFor: (sim: simulation, record: nativeWorkerRecord) => launchGrant | undefined,
  live: (sim: simulation) => campaignKey | undefined,
) {
  const scopes = new WeakMap<nativeWorkerRecord, invocation>();
  return {
    preflight(
      sim: simulation,
      record: nativeWorkerRecord,
      name: string,
      rules: boolean,
      args: unknown,
      native: ledger,
    ) {
      const operation =
        name === treasuryName("read")
          ? "read"
          : name === treasuryName("credit")
            ? "credit"
            : undefined;
      if (!operation) return;
      const grant = grantFor(sim, record);
      const key = live(sim);
      if (
        !grant ||
        !key ||
        grant.connectionId !== key.connectionId ||
        rules !== (operation === "credit")
      )
        return { reply: refusal(record, name) };
      const decoded = decodeTreasuryCommandArgs(args, operation, key);
      if (!decoded) return { reply: refusal(record, name) };
      const { requestId } = decoded;
      const call: invocation = { operation, key, requestId, args: decoded.args, native };
      if (operation === "credit") {
        const amountUnits = creditUnits(native, decoded.amountBn);
        if (!amountUnits) return { reply: reject(record, name, key, requestId, "invalid-amount") };
        if (!hasRulesMembership(sim, record.id))
          return { reply: reject(record, name, key, requestId, "credit-rejected") };
        call.amountUnits = amountUnits;
      }
      return { call };
    },
    invoke<T>(record: nativeWorkerRecord, call: invocation | undefined, run: () => T): T {
      if (!call) return run();
      scopes.set(record, call);
      try {
        return run();
      } finally {
        scopes.delete(record);
      }
    },
    facet(sim: simulation, record: nativeWorkerRecord) {
      const grant = grantFor(sim, record);
      if (!grant) return {};
      function execute(operation: operation, args: unknown): treasuryReply {
        const call = scopes.get(record);
        const key = live(sim);
        if (
          !call ||
          call.operation !== operation ||
          record.phase !== "command" ||
          !key ||
          call.key.connectionId !== key.connectionId ||
          call.key.sessionId !== key.sessionId ||
          call.key.sessionEpoch !== key.sessionEpoch ||
          grantFor(sim, record) !== grant ||
          !Array.isArray(args) ||
          args.length !== call.args.length ||
          !call.args.every((value, index) => args[index] === value)
        )
          throw new Error("Treasury invocation is outside the current command scope");
        const envelope = { owner: { modId: record.id, campaign: key }, requestId: call.requestId };
        if (operation === "read")
          return { ...envelope, operation, outcome: readCash(call.native, sim) };
        if (call.amountUnits === undefined)
          throw new Error("Treasury credit has no preflight amount");
        return {
          ...envelope,
          operation,
          outcome: creditCash(call.native, sim, call.amountUnits, record.id, call.requestId),
        };
      }
      return {
        geomodforgeTreasury: Object.freeze({
          read: (args: unknown) => execute("read", args),
          credit: (args: unknown) => execute("credit", args),
        }),
      };
    },
  };
}
