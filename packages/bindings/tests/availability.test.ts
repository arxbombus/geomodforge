import { mkdir, unlink, writeFile } from "node:fs/promises";
import { expect, test } from "vitest";
import { generateForTarget } from "../src/generate-bindings.js";
import { fixture } from "./fixture.js";

test.each([
  ["scope fund()", "binding/anchor-missing", undefined],
  ["scope boot()", undefined, "binding/anchor-missing"],
  ["scope boot();fund();fund()", undefined, "binding/anchor-ambiguous"],
  ["wrong boot();fund()", "binding/scope-mismatch", undefined],
  ["scope neither()", "binding/anchor-missing", "binding/anchor-missing"],
] as const)("resolves availability for %s", async (contents, bootCode, treasuryCode) => {
  await fixture(
    async ({ inputs, target }) => {
      const outcome = await generateForTarget(inputs, target);
      if (outcome.kind !== "ok") throw new Error(JSON.stringify(outcome));
      const { pack, report } = outcome.value;
      function expected(group: "boot" | "treasury", code: typeof bootCode | typeof treasuryCode) {
        if (!code) return { kind: "available" };
        const member = "electron/main.js";
        const id = group === "boot" ? "main-scheme" : "main-worker-scripts";
        const scopeMismatch = code === "binding/scope-mismatch";
        return {
          kind: "unavailable",
          diagnostic: {
            code,
            severity: "error",
            stage: "build",
            message: `Inspect ${group} selector ${id} in ${member}`,
            evidence: [
              {
                kind: "comparison",
                subject: `${group}/${member}/${id}`,
                expected: scopeMismatch ? "scope" : 1,
                observed: scopeMismatch
                  ? "missing preceding context"
                  : code === "binding/anchor-ambiguous"
                    ? 2
                    : 0,
              },
            ],
            related: [],
          },
        };
      }
      expect(report.bootstrap).toEqual(expected("boot", bootCode));
      expect(report.capabilities.treasury).toEqual(expected("treasury", treasuryCode));
      expect(Boolean(pack.boot)).toBe(!bootCode);
      expect(Boolean(pack.capabilities.treasury)).toBe(!treasuryCode);
    },
    { contents },
  );
});

test("a conflicting treasury write leaves boot unchanged", async () => {
  await fixture(async ({ inputs, target }) => {
    const initial = await generateForTarget(inputs, target);
    const conflict = await generateForTarget(inputs, {
      ...target,
      treasury: [
        {
          id: "main-worker-scripts",
          realm: "main",
          source: { kind: "packed", path: "electron/main.js" },
          literal: "oot",
          operation: "replace",
        },
      ],
    });
    if (initial.kind !== "ok" || conflict.kind !== "ok") throw new Error("Expected keyed outputs");
    expect(conflict.value.pack.boot).toEqual(initial.value.pack.boot);
    expect(conflict.value.pack.capabilities).toEqual({});
    expect(conflict.value.report.capabilities.treasury).toMatchObject({
      kind: "unavailable",
      diagnostic: { code: "binding/write-conflict" },
    });
  });
});

test.each(["missing", "changed", "a directory"])(
  "omits treasury when a helper is %s",
  async (mode) => {
    await fixture(async ({ inputs, target, helperPath }) => {
      const initial = await generateForTarget(inputs, target);
      if (mode !== "changed") await unlink(helperPath);
      if (mode === "a directory") await mkdir(helperPath);
      else if (mode === "changed") await writeFile(helperPath, "simulation-procesS");
      const outcome = await generateForTarget(inputs, target);
      if (initial.kind !== "ok" || outcome.kind !== "ok") throw new Error("Expected keyed outputs");
      expect(outcome.value.pack.boot).toEqual(initial.value.pack.boot);
      expect(outcome.value.pack.capabilities).toEqual({});
      expect(outcome.value.report.capabilities.treasury).toMatchObject({
        kind: "unavailable",
        diagnostic: { code: "binding/helper-mismatch" },
      });
    });
  },
);

test("a missing reserved-source scanner edit disables only treasury", async () => {
  await fixture(async ({ inputs, target }) => {
    const initial = await generateForTarget(inputs, target);
    const outcome = await generateForTarget(inputs, {
      ...target,
      treasury: [
        ...target.treasury,
        {
          id: "main-scanner-source",
          realm: "main",
          source: { kind: "packed", path: "electron/main.js" },
          literal: "restoreReservedSource()",
          operation: "replace",
        },
      ],
    });
    if (initial.kind !== "ok" || outcome.kind !== "ok") throw new Error("Expected keyed outputs");
    expect(outcome.value.pack.boot).toEqual(initial.value.pack.boot);
    expect(outcome.value.pack.capabilities).toEqual({});
    expect(outcome.value.report.capabilities.treasury).toMatchObject({
      kind: "unavailable",
      diagnostic: { code: "binding/anchor-missing" },
    });
  });
});
