import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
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

test("the built bin resolves its installer dependency from an unrelated cwd", () => {
  const run = (...args: string[]) =>
    spawnSync(process.execPath, [entry, ...args], {
      cwd: tmpdir(),
      encoding: "utf8",
    });
  const help = run("--help");
  expect(help.status).toBe(0);
  expect(help.stdout).toMatch(/\binstall\b/);
  expect(help.stdout).toMatch(/\bstatus\b/);
  expect(help.stdout).toMatch(/\brestore\b/);
  expect(run("install").status).toBe(2);
  for (const command of ["install", "status", "restore"]) {
    const image = command === "install" ? ["--image-path", "/missing-image"] : [];
    const result = run(
      command,
      "--bundle-path",
      "/missing-bundle",
      "--manifest-path",
      "/missing-manifest",
      ...image,
    );
    expect(result.status).toBe(1);
    expect(JSON.parse(result.stdout)).toMatchObject({ kind: "refused" });
  }
});

test("the built installer exposes exactly three asynchronous operations", () => {
  const entryUrl = import.meta.resolve("@geomodforge/installer");
  const source = `
    import assert from "node:assert/strict";
    const api = await import(process.argv[1]);
    assert.deepEqual(Object.keys(api), ["install", "restore", "status"]);
    const input = { bundlePath: "/missing-bundle", manifestPath: "/missing-manifest", imagePath: "/missing-image" };
    for (const run of Object.values(api)) {
      const result = run(input);
      assert(result instanceof Promise);
      assert.equal((await result).kind, "refused");
    }
  `;
  const result = spawnSync(process.execPath, ["--input-type=module", "-e", source, entryUrl], {
    cwd: tmpdir(),
    encoding: "utf8",
  });
  expect(result, result.stderr).toMatchObject({ status: 0, stdout: "", stderr: "" });
});
