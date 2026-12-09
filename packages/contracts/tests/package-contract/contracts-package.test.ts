import { readFileSync } from "node:fs";
import {
  type bindingKey,
  type bindingPack,
  type bindingReport,
  type byteFingerprint,
  type compiledDescriptor,
  compiledFormatVersion,
  decodeCompiledDescriptor,
  decodeTreasuryReply,
  decodeTreasuryRequest,
  type nativeManifest,
  type realmOutputLabel,
  reservedDescriptorKey,
  reservedDescriptorPath,
  type runtimeRealm,
  runtimeRealms,
  type treasuryReply,
  type treasuryRequest,
} from "@geomodforge/contracts";
import { expect, test } from "vitest";

function roundTrip(value: unknown): unknown {
  return JSON.parse(JSON.stringify(value));
}

type bootGroup = {
  hooks: readonly {
    id: string;
    operation: "verify" | "insert" | "replace";
    source: { kind: "packed" | "loose-worker"; path: string };
    startByte: number;
    endByte: number;
    expectedBytes: string;
    slot: string;
    side?: "before" | "after";
  }[];
  symbolSlots: Readonly<Record<runtimeRealm, Readonly<Record<string, string>>>>;
  unpackedEvidence: readonly { path: string; fingerprint: byteFingerprint }[];
};

test("AC1: built root and complete build keys", () => {
  const manifest = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8"));
  expect(manifest.exports).toEqual({
    ".": { types: "./dist/index.d.ts", import: "./dist/index.js" },
  });
  const fingerprint = { sizeBytes: 10, sha256: "a".repeat(64) };
  const key: bindingKey = {
    build: {
      keyVersion: 1,
      gameVersion: "1.2.2",
      store: { kind: "steam", appId: "940230", buildId: "27160664" },
      target: { platform: "darwin", arch: "arm64" },
      pristine: {
        asar: fingerprint,
        worker: fingerprint,
        executable: fingerprint,
        plist: fingerprint,
        seal: fingerprint,
      },
    },
    generatorRevision: "test",
    bindingSchemaVersion: 1,
  };
  const expectedKey = JSON.parse(
    `{"build":{"keyVersion":1,"gameVersion":"1.2.2","store":{"kind":"steam","appId":"940230","buildId":"27160664"},"target":{"platform":"darwin","arch":"arm64"},"pristine":{${["asar", "worker", "executable", "plist", "seal"].map((role) => `"${role}":{"sizeBytes":10,"sha256":"${"a".repeat(64)}"}`).join(",")}}},"generatorRevision":"test","bindingSchemaVersion":1}`,
  );
  const boot: bootGroup = {
    hooks: [
      {
        id: "anchor",
        operation: "verify",
        source: { kind: "packed", path: "main.js" },
        startByte: 0,
        endByte: 1,
        expectedBytes: "YQ==",
        slot: "boot",
      },
    ],
    symbolSlots: {
      main: { boot: "start" },
      preload: { boot: "bridge" },
      renderer: { boot: "mount" },
      worker: { boot: "initialize" },
    },
    unpackedEvidence: [],
  };
  const pack: bindingPack<bootGroup> = { key, boot, capabilities: {} };
  const report: bindingReport = {
    key,
    bootstrap: { kind: "available" },
    capabilities: {
      treasury: {
        kind: "unavailable",
        diagnostic: {
          code: "binding/anchor-missing",
          severity: "warning",
          stage: "build",
          message: "Missing treasury anchor",
        },
      },
    },
  };
  expect(roundTrip(pack)).toEqual({
    key: expectedKey,
    boot: JSON.parse(
      '{"hooks":[{"id":"anchor","operation":"verify","source":{"kind":"packed","path":"main.js"},"startByte":0,"endByte":1,"expectedBytes":"YQ==","slot":"boot"}],"symbolSlots":{"main":{"boot":"start"},"preload":{"boot":"bridge"},"renderer":{"boot":"mount"},"worker":{"boot":"initialize"}},"unpackedEvidence":[]}',
    ),
    capabilities: {},
  });
  expect(roundTrip(report)).toEqual({
    key: expectedKey,
    bootstrap: { kind: "available" },
    capabilities: {
      treasury: {
        kind: "unavailable",
        diagnostic: {
          code: "binding/anchor-missing",
          severity: "warning",
          stage: "build",
          message: "Missing treasury anchor",
        },
      },
    },
  });
  const labels: realmOutputLabel[] = runtimeRealms.map((realm) => ({ key, realm }));
  expect(roundTrip(labels)).toEqual(
    ["main", "preload", "renderer", "worker"].map((realm) => ({ key: expectedKey, realm })),
  );
});

test("AC1: native format 3 and reserved descriptor", () => {
  const native: nativeManifest = {
    id: "test",
    version: "1.0.0",
    name: "Test",
    contentApi: 3,
    tier: "code",
    requires: [],
    script: "worker.js",
    locales: { en: "locales/en.json" },
    data: { [reservedDescriptorKey]: reservedDescriptorPath },
  };
  expect(roundTrip(native)).toEqual(
    JSON.parse(
      '{"id":"test","version":"1.0.0","name":"Test","contentApi":3,"tier":"code","requires":[],"script":"worker.js","locales":{"en":"locales/en.json"},"data":{"geomodforge-package":"geomodforge/package.json"}}',
    ),
  );
  const descriptor: compiledDescriptor = {
    formatVersion: compiledFormatVersion,
    sdkRange: "^1.0.0",
    runtimeRange: "1.0.0",
    requiredCapabilities: ["future"],
    optionalCapabilities: ["treasury"],
    roles: [
      { role: "renderer-entry", path: "geomodforge/ui.js" },
      { role: "renderer-style", path: "geomodforge/styles.css" },
    ],
  };
  expect(decodeCompiledDescriptor(roundTrip(descriptor))).toEqual({
    kind: "ok",
    diagnostics: [],
    value: JSON.parse(
      '{"formatVersion":1,"sdkRange":"^1.0.0","runtimeRange":"1.0.0","requiredCapabilities":["future"],"optionalCapabilities":["treasury"],"roles":[{"role":"renderer-entry","path":"geomodforge/ui.js"},{"role":"renderer-style","path":"geomodforge/styles.css"}]}',
    ),
  });
  for (const patch of [
    { roles: [] },
    { roles: [...descriptor.roles, descriptor.roles[0]] },
    { roles: [{ role: "renderer-entry", path: "geomodforge/styles.css" }] },
    { roles: [{ role: "renderer-entry", path: "../geomodforge/ui.js" }] },
    { optionalCapabilities: ["future"] },
  ]) {
    expect(decodeCompiledDescriptor({ ...descriptor, ...patch }).kind).toBe("refused");
  }
});

test("AC1: treasury wire shape and projection", () => {
  const owner = {
    modId: "test",
    campaign: { connectionId: "connection", sessionId: "campaign", sessionEpoch: 0 },
  };
  const read: treasuryRequest = { owner, requestId: "1", operation: "read" };
  const credit: treasuryRequest = { owner, requestId: "2", operation: "credit", amountBn: 2 };
  const readReply: treasuryReply = { ...read, outcome: { kind: "ok", value: { balanceBn: 4 } } };
  const creditReply: treasuryReply = {
    owner,
    requestId: "2",
    operation: "credit",
    outcome: { kind: "ok", value: { beforeBn: 4, afterBn: 6 } },
  };
  const unknown: treasuryReply = {
    ...creditReply,
    outcome: { kind: "issue", reason: "outcome-unknown" },
  };
  const readWire = JSON.parse(
    '{"owner":{"modId":"test","campaign":{"connectionId":"connection","sessionId":"campaign","sessionEpoch":0}},"requestId":"1","operation":"read"}',
  );
  expect(decodeTreasuryRequest(roundTrip(read))).toEqual(readWire);
  const creditWire = JSON.parse(
    '{"owner":{"modId":"test","campaign":{"connectionId":"connection","sessionId":"campaign","sessionEpoch":0}},"requestId":"2","operation":"credit","amountBn":2}',
  );
  expect(decodeTreasuryRequest(roundTrip(credit))).toEqual(creditWire);
  const readReplyWire = JSON.parse(
    '{"owner":{"modId":"test","campaign":{"connectionId":"connection","sessionId":"campaign","sessionEpoch":0}},"requestId":"1","operation":"read","outcome":{"kind":"ok","value":{"balanceBn":4}}}',
  );
  expect(decodeTreasuryReply(roundTrip(readReply))).toEqual(readReplyWire);
  const creditReplyWire = JSON.parse(
    '{"owner":{"modId":"test","campaign":{"connectionId":"connection","sessionId":"campaign","sessionEpoch":0}},"requestId":"2","operation":"credit","outcome":{"kind":"ok","value":{"beforeBn":4,"afterBn":6}}}',
  );
  expect(decodeTreasuryReply(roundTrip(creditReply))).toEqual(creditReplyWire);
  const unknownWire = JSON.parse(
    '{"owner":{"modId":"test","campaign":{"connectionId":"connection","sessionId":"campaign","sessionEpoch":0}},"requestId":"2","operation":"credit","outcome":{"kind":"issue","reason":"outcome-unknown"}}',
  );
  expect(decodeTreasuryReply(roundTrip(unknown))).toEqual(unknownWire);
  const extraOwner = {
    ...owner,
    internal: true,
    campaign: { ...owner.campaign, secret: true },
  };
  expect(decodeTreasuryRequest({ ...read, owner: extraOwner, private: true })).toEqual(readWire);
  expect(decodeTreasuryRequest({ ...credit, owner: extraOwner, private: true })).toEqual(
    creditWire,
  );
  expect(
    decodeTreasuryReply({
      ...readReply,
      owner: { ...extraOwner, modId: "other" },
      requestId: "different",
      private: true,
      outcome: { kind: "ok", private: true, value: { balanceBn: 4, private: true } },
    }),
  ).toEqual({
    requestId: "different",
    owner: { ...readWire.owner, modId: "other" },
    operation: "read",
    outcome: { kind: "ok", value: { balanceBn: 4 } },
  });
  expect(decodeTreasuryReply({ ...creditReply, owner: extraOwner, private: true })).toEqual(
    creditReplyWire,
  );
  for (const amountBn of [0, -1]) {
    const other = { ...credit, amountBn, owner: { ...owner, modId: "other" } };
    expect(decodeTreasuryRequest(other)).toEqual(other);
  }
  for (const invalid of [
    { ...read, amountBn: 0 },
    { ...credit, amountBn: Infinity },
    { ...read, owner: {} },
    { ...read, owner: { ...owner, campaign: { ...owner.campaign, sessionEpoch: -1 } } },
  ]) {
    expect(decodeTreasuryRequest(invalid)).toBeUndefined();
  }
  for (const outcome of [
    { kind: "issue", reason: "outcome-unknown" },
    { kind: "issue", reason: "read-failed", value: {} },
    { kind: "ok", value: { balanceBn: NaN } },
    { kind: "ok", value: { balanceBn: 4, beforeBn: 2 } },
  ]) {
    expect(decodeTreasuryReply({ ...readReply, outcome })).toBeUndefined();
  }
});

test("AC1: treasury issue reasons are operation specific", () => {
  const envelope = {
    owner: { modId: "mod", campaign: { connectionId: "c", sessionId: "s", sessionEpoch: 1 } },
    requestId: "issue",
  };
  for (const [reason, validOperations] of [
    ["unavailable", ["read", "credit"]],
    ["session-ended", ["read", "credit"]],
    ["read-failed", ["read"]],
    ["invalid-amount", ["credit"]],
    ["credit-rejected", ["credit"]],
    ["outcome-unknown", ["credit"]],
    ["unknown", []],
  ] satisfies [string, string[]][]) {
    for (const operation of ["read", "credit"]) {
      const reply = { ...envelope, operation, outcome: { kind: "issue", reason } };
      expect(decodeTreasuryReply(roundTrip(reply))).toEqual(
        validOperations.includes(operation) ? reply : undefined,
      );
    }
  }
});

test("AC2: authoring and admission share the built version matcher", async () => {
  const contracts = await import("@geomodforge/contracts");
  expect(Object.keys(contracts).sort()).toEqual(
    [
      "asarBasename",
      "availabilityKind",
      "bindingArtifact",
      "bindingCode",
      "bindingGroupTag",
      "bindingOperation",
      "bindingSide",
      "bindingSlot",
      "bindingSlotLayout",
      "bindingSource",
      "canonicalJson",
      "capabilityId",
      "compareEdits",
      "createBindingKey",
      "diagnosticSeverity",
      "diagnosticStage",
      "effectiveEditPosition",
      "evidenceKind",
      "durableRecord",
      "electronWindowEvent",
      "ipcOperation",
      "launchCarrier",
      "matchesCommittedReceipt",
      "matchesPreparedJournal",
      "gamePageGlobal",
      "helperMembers",
      "macMember",
      "macRolePaths",
      "macUnpackedPrefix",
      "macWorkerBasename",
      "mainApi",
      "mainHookApi",
      "mainLaunchApi",
      "mainResponseApi",
      "modFormat",
      "nativePackage",
      "nativePresentationKey",
      "pairingRecord",
      "preloadApi",
      "pristineRole",
      "qualificationRunnerOption",
      "qualificationSignal",
      "realmId",
      "releaseCode",
      "releaseImageFilename",
      "releaseRevisionPreimage",
      "installerDiagnostic",
      "installerCommand",
      "installerFlag",
      "macBundleName",
      "transactionPrefix",
      "isBackupComponent",
      "isStableRuntimeVersion",
      "installerGameState",
      "installerTargetClass",
      "qualificationFixture",
      "qualificationObservation",
      "qualificationRefusal",
      "specimenRootEnvironment",
      "releaseRoleOrder",
      "rendererApi",
      "rendererBridgeKey",
      "rendererManagerApi",
      "rendererOutlet",
      "rendererRoleRows",
      "resultKind",
      "runtimeBuildDefine",
      "runtimeGlobalPrefix",
      "sortHelperInventory",
      "treasuryAvailability",
      "versionMatch",
      "workerApi",
      "workerBootSuffix",
      "workerPreflightApi",
      "writesConflict",

      "compiledFormatVersion",
      "decodeCompiledDescriptor",
      "decodeTreasuryReply",
      "decodeTreasuryRequest",
      "frameworkConsent",
      "gameArch",
      "gamePlatform",
      "gameStore",
      "macBuild",
      "macHeader",
      "macManifestName",
      "matchVersionRange",
      "readRecord",
      "rendererLinkage",
      "rendererProtocol",
      "reservedDescriptorKey",
      "reservedDescriptorPath",
      "runtimeRealms",
      "treasuryAccount",
      "transactionArtifacts",
      "treasuryCommand",
      "treasuryIssuedOptions",
      "treasuryFacet",
      "treasuryOperation",
      "treasuryOutcome",
    ].sort(),
  );
  const match = contracts.matchVersionRange;
  for (const [minimum, below, upper] of [
    ["1.2.3", "1.2.2", "2.0.0"],
    ["0.1.2", "0.1.1", "0.2.0"],
    ["0.0.3", "0.0.2", "0.0.4"],
    ["0.0.0", "0.0.0", "0.0.1"],
  ] as const) {
    expect(match(minimum, minimum)).toBe("compatible");
    expect(match(minimum, `^${minimum}`)).toBe("compatible");
    if (below !== minimum) expect(match(below, `^${minimum}`)).toBe("incompatible");
    expect(match(upper, `^${minimum}`)).toBe("incompatible");
    expect(match(upper, minimum)).toBe("incompatible");
  }
  expect(match("1.9.4", "^1.2.3")).toBe("compatible");
  expect(match("0.1.9", "^0.1.2")).toBe("compatible");
  const long = "9".repeat(50);
  expect(match(`1.${long}2.0`, `^1.${long}1.0`)).toBe("compatible");
  expect(match(`1.${long}1.0`, `^1.${long}2.0`)).toBe("incompatible");
  for (const invalid of [
    " 1.2.3",
    "1.2.3\n",
    "01.2.3",
    "1.2",
    "1.2.3-beta",
    ">=1.2.3",
    "~1.2.3",
    "1.2.3 || 2.0.0",
  ]) {
    expect(match(invalid, "1.2.3")).toBe("malformed");
    expect(match("1.2.3", invalid)).toBe("malformed");
  }
});
