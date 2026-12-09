import { spawn } from "node:child_process";
import { mkdir, mkdtemp, readFile, realpath, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createBindingKey,
  durableRecord,
  macBuild,
  matchesCommittedReceipt,
  qualificationSignal,
  realmId,
} from "@geomodforge/contracts";
import { expect, test } from "vitest";
import { sha256 } from "./inventory.ts";
import {
  hasSteamLogon,
  type launchEntry,
  matchesMatrixCandidate,
  requireRendererLog,
  verifyLaunchPair,
  verifyObserverWindow,
  verifyRetirement,
  verifyRoleFingerprints,
  verifyTreasuryCredit,
  verifyTreasuryRead,
} from "./launch-observation.ts";
import { observeSpawn } from "./observe-spawn.ts";
import { startupCase, withReceiptFault } from "./receipt-faults.ts";

const key = createBindingKey();
const main = { realm: realmId.main, key };

test("matrix resume requires the candidate that produced the refreshed inert snapshots", () => {
  const original = {
    composition: { image: "original" },
    fixtures: { primary: { sha256: "original" } },
  };
  const refreshed = {
    composition: { image: "refreshed" },
    fixtures: { primary: { sha256: "refreshed" } },
  };

  expect(matchesMatrixCandidate({ ...original, ac5Refresh: refreshed }, original)).toBe(false);
  expect(
    matchesMatrixCandidate(
      { ...original, ac5Refresh: { ...original, fixtures: refreshed.fixtures } },
      original,
    ),
  ).toBe(false);
  expect(matchesMatrixCandidate({ ...original, ac5Refresh: refreshed }, refreshed)).toBe(false);
  expect(matchesMatrixCandidate(original, original)).toBe(true);
  expect(matchesMatrixCandidate({ ...original, ac5Refresh: original }, original)).toBe(true);
});

test("AC1 accepts a completed Steam logon followed by logged-on status messages", () => {
  const logon = [
    "[Logging On, 4, 1] RecvMsgClientLogOnResponse() : 'OK'",
    "[Logged On, 4, 1] RecvMsgClientLogOnResponse() : processing complete",
    "[Logged On, 4, 1] ScheduledAttemptReconnect() not reconnecting due to already having an hConnection",
  ].join("\n");
  expect(hasSteamLogon(logon)).toBe(true);
  expect(hasSteamLogon(`${logon}\n[Logged Off, 0, 0]`)).toBe(false);
  expect(hasSteamLogon(`${logon}\n[Disconnected]\n[Connecting, 0, 0]`)).toBe(false);
  expect(hasSteamLogon(`${logon}\n[Logged Off]\n[Logged On] Waiting`)).toBe(false);
});

function pair(attached: boolean): [launchEntry, launchEntry] {
  const identity = {
    main,
    launchId: "63d9aa10-52c8-41cb-a6d0-8495389462dc",
    journalSha256: attached ? macBuild.pristine.asar.sha256 : null,
    attached,
  };
  return [
    {
      ...identity,
      endpoint: { realm: realmId.renderer, key },
      preload: { realm: realmId.preload, key },
    },
    { ...identity, endpoint: { realm: realmId.worker, key } },
  ];
}

test("AC1 accepts matching committed and refused launch pairs", () => {
  expect(() => verifyLaunchPair(pair(true), true)).not.toThrow();
  expect(() => verifyLaunchPair(pair(false), false)).not.toThrow();
});

test("AC1 rejects duplicate worker entries", () => {
  const [renderer, worker] = pair(true);
  expect(() => verifyLaunchPair([renderer, worker, worker], true)).toThrow();
});

test("AC1 rejects a worker from another launch", () => {
  const [renderer, worker] = pair(true);
  expect(() =>
    verifyLaunchPair(
      [renderer, { ...worker, launchId: "0633ef45-c3ca-4789-8076-54161f94c420" }],
      true,
    ),
  ).toThrow();
});

test("AC1 rejects receipts with different journal digests", () => {
  const [renderer, worker] = pair(true);
  expect(() =>
    verifyLaunchPair(
      [renderer, { ...worker, journalSha256: macBuild.pristine.worker.sha256 }],
      true,
    ),
  ).toThrow();
});

test("AC1 rejects unexpected attachment in a refused launch", () => {
  const [renderer, worker] = pair(false);
  expect(() => verifyLaunchPair([renderer, { ...worker, attached: true }], false)).toThrow();
});

test("AC1 rejects agreement on a build other than the pinned binding", () => {
  const wrongKey = { ...key, generatorRevision: "unexpected" };
  const bind = (label: launchEntry["main"]) => ({ ...label, key: wrongKey });
  const mismatched = pair(true).map((entry) => ({
    ...entry,
    main: bind(entry.main),
    endpoint: bind(entry.endpoint),
    ...(entry.preload ? { preload: bind(entry.preload) } : {}),
  }));
  expect(() => verifyLaunchPair(mismatched, true)).toThrow("bound build");
});

test.each([startupCase.prepared, startupCase.mismatch])(
  "AC1 restores the original receipt and mode when %s observation fails",
  async (scenario) => {
    const root = await mkdtemp(join(await realpath(tmpdir()), "geomodforge-receipt-oracle-"));
    try {
      const transactionId = `${durableRecord.prefix}test`;
      const directory = join(root, transactionId);
      await mkdir(directory);
      const journal = Buffer.from("{}");
      await writeFile(join(directory, durableRecord.journal), journal);
      const receiptPath = join(directory, durableRecord.receipt);
      const original = {
        schemaVersion: durableRecord.schemaVersion,
        state: durableRecord.committed,
        transactionId,
        journalSha256: sha256(journal),
      };
      const bytes = `${JSON.stringify(original, null, 2)}\n`;
      await writeFile(receiptPath, bytes, { mode: 0o640 });
      const mode = (await stat(receiptPath)).mode;
      const failure = new Error("Observer interrupted");
      await expect(
        withReceiptFault(join(root, "Disposable.app"), scenario, async (digest) => {
          expect(digest).toBe(original.journalSha256);
          if (scenario === startupCase.prepared) {
            await expect(readFile(receiptPath)).rejects.toMatchObject({ code: "ENOENT" });
          } else {
            const record = JSON.parse(await readFile(receiptPath, "utf8"));
            expect(record.journalSha256).toMatch(/^[a-f0-9]{64}$/);
            expect({ ...record, journalSha256: digest }).toEqual(original);
            expect(matchesCommittedReceipt(record, transactionId, digest)).toBe(false);
          }
          throw failure;
        }),
      ).rejects.toBe(failure);
      expect(await readFile(receiptPath, "utf8")).toBe(bytes);
      expect((await stat(receiptPath)).mode).toBe(mode);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  },
);

test("AC5 rejects an inert inspection without a completed observer window", () => {
  const window = { launch: "a", readyAt: 1, startAt: 2, endAt: 3 };
  expect(() => verifyObserverWindow(window, "a")).not.toThrow();
  expect(() => verifyObserverWindow({ ...window, endAt: window.startAt }, "a")).toThrow(
    "completed observation window",
  );
});

test("AC3 rejects substituted role bytes even at the exact inventory path and size", () => {
  const role = { path: "ui.js", sizeBytes: 1, sha256: sha256(Buffer.from("a")) };
  expect(() => verifyRoleFingerprints([role], [role])).not.toThrow();
  expect(() =>
    verifyRoleFingerprints([role], [{ ...role, sha256: sha256(Buffer.from("b")) }]),
  ).toThrow("independent file inventory");
});

test("AC3 detects a retired mount still responding to the shared stimulus", () => {
  const observation = {
    previous: "mount-a",
    replacement: "mount-b",
    before: ["mount-a"],
    retired: ["mount-a"],
    after: ["mount-b"],
  };
  expect(() => verifyRetirement(observation)).not.toThrow();
  expect(() => verifyRetirement({ ...observation, after: ["mount-a", "mount-b"] })).toThrow(
    "isolate the replacement mount",
  );
});

test("AC2 requires owner integrity before credit and both independent balance deltas", () => {
  const rulesId = "mod:fixture";
  const first = {
    campaign: "new-campaign",
    seat: "seat",
    account: "cash",
    paused: true,
    day: 1,
    cashBn: 100,
    integrity: [],
  };
  const marked = { ...first, day: 2, integrity: [rulesId] };
  const sample = {
    first,
    marked,
    after: { ...marked, cashBn: 101 },
    rulesId,
    displayBeforeBn: 100,
    displayAfterBn: 101,
    replyBn: 101,
  };
  expect(() => verifyTreasuryRead(first, first, 100)).not.toThrow();
  expect(() => verifyTreasuryRead(first, { ...first, integrity: [rulesId] }, 100)).toThrow(
    "preserve the native cash and integrity",
  );
  expect(() => verifyTreasuryCredit(sample)).not.toThrow();
  expect(() => verifyTreasuryCredit({ ...sample, marked: { ...marked, integrity: [] } })).toThrow(
    "integrity marker before credit",
  );
  expect(() => verifyTreasuryCredit({ ...sample, displayAfterBn: 100 })).toThrow(
    "both independent readings",
  );
});

test("a failed spawn settles shutdown and allows restoration", async () => {
  const { started, exited } = observeSpawn(spawn("/geomodforge-qualify-missing-executable"));
  let restored = false;
  async function observe() {
    try {
      await started;
    } finally {
      await exited;
      restored = true;
    }
  }
  await expect(observe()).rejects.toMatchObject({ code: "ENOENT" });
  expect(restored).toBe(true);
});

test("AC5 rejects a missing or removed renderer evaluator log and a foreign launch", async () => {
  const scratch = await realpath(await mkdtemp(join(tmpdir(), "geomodforge-renderer-log-")));
  try {
    const log = join(scratch, qualificationSignal.rendererLog);
    const read = () => readFile(log, "utf8");
    await expect(requireRendererLog(read, "current")).rejects.toThrow("log is missing");
    const marker = (launchId: string) =>
      `${qualificationSignal.tag} ${JSON.stringify({
        kind: qualificationSignal.rendererReadiness,
        realm: realmId.renderer,
        launchId,
      })}\n`;
    await writeFile(log, marker("foreign"));
    await expect(requireRendererLog(read, "current")).rejects.toThrow("launch-matched readiness");
    const contents = marker("current");
    await writeFile(log, contents);
    await expect(requireRendererLog(read, "current")).resolves.toBe(contents);
    await rm(log);
    await expect(requireRendererLog(read, "current")).rejects.toThrow("log is missing");
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
});
