import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { generateBindings } from "@geoplanetical-modkit/bindings";
import { macBuild, macHeader } from "@geoplanetical-modkit/contracts";
import { expect, test } from "vitest";

test("imports the built named root", async () => {
  await expect(
    generateBindings({ build: macBuild, asarHeaderSha256: macHeader.slice(1), bundleRoot: "" }),
  ).resolves.toMatchObject({ kind: "refused" });
});

test("checks the built declarations from a strict external consumer", () => {
  const root = mkdtempSync(join(tmpdir(), "binding-consumer-"));
  try {
    const scope = join(root, "node_modules", "@geoplanetical-modkit");
    mkdirSync(scope, { recursive: true });
    symlinkSync(fileURLToPath(new URL("../../", import.meta.url)), join(scope, "bindings"), "dir");
    writeFileSync(
      join(root, "consumer.mts"),
      `
import { generateBindings, type bindingGroup, type bindingPack, type generationInputs } from "@geoplanetical-modkit/bindings";
export async function consume(input: generationInputs): Promise<bindingPack<bindingGroup> | undefined> {
  const result = await generateBindings(input);
  return result.kind === "ok" ? result.value.pack : undefined;
}
`,
    );
    const require = createRequire(import.meta.url);
    const types = join(root, "node_modules", "@types");
    mkdirSync(types);
    symlinkSync(dirname(require.resolve("@types/node/package.json")), join(types, "node"), "dir");
    const compiler = join(dirname(require.resolve("typescript/package.json")), "bin/tsc");
    execFileSync(
      process.execPath,
      [compiler, "--noEmit", "--strict", "--module", "nodenext", "--types", "node", "consumer.mts"],
      { cwd: root, stdio: "inherit" },
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
