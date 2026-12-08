import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";
import metadata from "../../package.json" with { type: "json" };

const { bin, version } = metadata;

const entry = fileURLToPath(new URL(`../../${bin.geomodforge}`, import.meta.url));

test("the public bin has a Node shebang and reports its package version", () => {
  expect(readFileSync(entry, "utf8")).toMatch(/^#!\/usr\/bin\/env node\r?\n/);
  const result = spawnSync(process.execPath, [entry, "--version"], { encoding: "utf8" });
  expect(result).toMatchObject({ status: 0, stdout: `${version}\n`, stderr: "" });
});

test("the public bin writes one diagnostic for an unknown option", () => {
  const result = spawnSync(process.execPath, [entry, "--unknown-option"], { encoding: "utf8" });
  expect(result).toMatchObject({ status: 2, stdout: "" });
  expect(result.stderr).toMatch(/^Error \[usage\] [^\r\n]*--unknown-option[^\r\n]*\n$/);
});
