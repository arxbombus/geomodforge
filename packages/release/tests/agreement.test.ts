import {
  availabilityKind,
  bindingSlot,
  capabilityId,
  pristineRole,
  realmId,
  releaseCode,
  resultKind,
} from "@geomodforge/contracts";
import { expect, test } from "vitest";
import { composeReleaseImage } from "../src/index.js";
import { inputFixture } from "./fixtures/artifacts.js";

function refuses(input: Parameters<typeof composeReleaseImage>[0], code: releaseCode) {
  const result = composeReleaseImage(input);
  expect(result).toMatchObject({ kind: resultKind.refused, diagnostic: { code } });
  expect(result).not.toHaveProperty("value");
  return result;
}

test.each([false, true])("accepts matching artifacts with treasury enabled=%s", (enabled) => {
  expect(composeReleaseImage(inputFixture(enabled)).kind).toBe(resultKind.ok);
});

test("requires the report and known availability", () => {
  const input = inputFixture();
  refuses({ ...input, report: undefined }, releaseCode.reportRequired);
  refuses({ ...input, report: { ...input.report, bootstrap: {} } }, releaseCode.invalidInput);
});

test("checks the full pin independently in pack, report and realm keys", () => {
  const input = inputFixture();
  refuses(
    { ...input, pack: { ...input.pack, key: { ...input.pack.key, generatorRevision: "6" } } },
    releaseCode.keyMismatch,
  );
  refuses(
    {
      ...input,
      report: { ...input.report, key: { ...input.report.key, bindingSchemaVersion: 2 } },
    },
    releaseCode.keyMismatch,
  );
  const altered = structuredClone(input.pack.key);
  altered.build.pristine[pristineRole.plist].sizeBytes++;
  const realms = input.realms.map((output) => ({
    ...output,
    label: { ...output.label, key: altered },
  }));
  refuses({ ...input, realms }, releaseCode.keyMismatch);
  refuses(
    { pack: { ...input.pack, key: altered }, report: { ...input.report, key: altered }, realms },
    releaseCode.keyMismatch,
  );
});

test("requires boot and all four unique labeled bound realms", () => {
  const input = inputFixture();
  const [first, ...rest] = input.realms;
  if (!first) throw new Error("missing fixture realm");
  refuses({ ...input, pack: { ...input.pack, boot: undefined } }, releaseCode.bootRequired);
  refuses({ ...input, realms: rest }, releaseCode.missingRealm);
  refuses({ ...input, realms: [first, first, ...rest.slice(1)] }, releaseCode.duplicateRealm);
  refuses({ ...input, realms: [...input.realms, first] }, releaseCode.duplicateRealm);
  refuses(
    { ...input, realms: [{ ...first, label: { ...first.label, realm: "other" } }, ...rest] },
    releaseCode.unknownRealm,
  );
  refuses(
    { ...input, realms: [{ ...first, receipt: undefined }, ...rest] },
    releaseCode.unboundRealm,
  );
});

test("requires verify hooks and write snippets for boot", () => {
  const input = inputFixture();
  const boot = {
    ...input.pack.boot,
    hooks: input.pack.boot.hooks.filter(({ id }) => id !== bindingSlot.mainScheme),
  };
  refuses({ ...input, pack: { ...input.pack, boot } }, releaseCode.incompleteBoot);
  delete input.realms.find(({ label }) => label.realm === realmId.main)?.snippets[
    bindingSlot.mainGameWindow
  ];
  refuses(input, releaseCode.incompleteBoot);
});

test("checks treasury even when the preload snippets match", () => {
  const input = inputFixture();
  const other = inputFixture(true);
  const preload = input.realms.find(({ label }) => label.realm === realmId.preload);
  const optional = other.realms.find(({ label }) => label.realm === realmId.preload);
  expect(preload?.snippets).toEqual(optional?.snippets);
  refuses(
    { ...input, realms: input.realms.map((output) => (output === preload ? optional : output)) },
    releaseCode.treasuryUnavailable,
  );
  const main = input.realms.find(({ label }) => label.realm === realmId.main);
  if (!main) throw new Error("missing fixture realm");
  main.snippets[bindingSlot.mainScannerRead] = "!";
  refuses(input, releaseCode.treasuryUnavailable);
});

test("requires treasury ledger and complete helper inventory", () => {
  const input = inputFixture(true);
  const [missingHelper, ...remainingHelpers] = input.optional.unpackedEvidence;
  const worker = input.realms.find(({ label }) => label.realm === realmId.worker);
  if (!worker || !missingHelper) throw new Error("incomplete treasury fixture");
  const partial = (group: unknown) => ({
    ...input,
    pack: { ...input.pack, capabilities: { [capabilityId.treasury]: group } },
  });
  expect(
    refuses(partial({ ...input.optional, workerLedger: undefined }), releaseCode.partialTreasury),
  ).toMatchObject({
    diagnostic: { evidence: [{ subject: `${capabilityId.treasury}.workerLedger` }] },
  });
  const withoutHelper = partial({ ...input.optional, unpackedEvidence: remainingHelpers });
  expect(refuses(withoutHelper, releaseCode.partialTreasury)).toMatchObject({
    diagnostic: {
      evidence: [
        { subject: missingHelper.path, expected: "one helper row", observed: "absent helper" },
      ],
    },
  });
  delete worker.snippets[bindingSlot.workerCommand];
  expect(refuses(withoutHelper, releaseCode.partialTreasury)).toMatchObject({
    diagnostic: {
      evidence: [
        {
          subject: `${realmId.worker}/${bindingSlot.workerCommand}`,
          expected: "nonempty write snippet",
          observed: "absent snippet",
        },
      ],
    },
  });
});

test("validates edits before comparing stamps", () => {
  const input = inputFixture();
  const hook = input.pack.boot.hooks[0];
  if (!hook) throw new Error("missing fixture hook");
  hook.expectedBytes = "eA";
  refuses(input, releaseCode.invalidEdit);
});

test("reports helper drift before pack drift, then checks producer versions", () => {
  const input = inputFixture(true);
  const helper = input.optional.unpackedEvidence[0];
  const main = input.realms.find(({ label }) => label.realm === realmId.main);
  if (!helper || !main) throw new Error("incomplete fixture");
  helper.fingerprint.sha256 = "b".repeat(64);
  const refusal = refuses(input, releaseCode.helperDrift);
  expect(refusal).toMatchObject({
    diagnostic: { evidence: [{ subject: `${realmId.main}/${helper.path}` }] },
  });
  helper.fingerprint.sha256 = "a".repeat(64);
  const hook = input.pack.boot.hooks[0];
  if (!hook) throw new Error("missing fixture hook");
  hook.startByte++;
  hook.endByte++;
  refuses(input, releaseCode.bindingDrift);
  input.stamp();
  main.receipt.runtimeVersion = "";
  refuses(input, releaseCode.versionMismatch);
  expect(main.receipt.treasury).toBe(availabilityKind.available);
});

test("refuses an insert strictly inside a replacement", () => {
  const input = inputFixture();
  const hooks = input.pack.boot.hooks;
  const replace = hooks.find(({ id }) => id === bindingSlot.mainModSnapshot);
  const insert = hooks.find(({ id }) => id === bindingSlot.mainGameWindow);
  if (!replace || !insert) throw new Error("missing main hooks");
  replace.endByte = replace.startByte + 3;
  replace.expectedBytes = Buffer.from("xxx").toString("base64");
  insert.startByte = replace.startByte + 1;
  insert.endByte = insert.startByte + 1;
  input.stamp();
  refuses(input, releaseCode.invalidEdit);
});
