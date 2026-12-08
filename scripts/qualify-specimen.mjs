import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const fixtures = "D:/geomodforge-fixtures";
const master = path.join(fixtures, "master-1.2.2-27160664");
const inventory = `${master}.sha256`;
const evidenceBase = fileURLToPath(
  new URL("../.agent-workspace/gate-a/impl/g-a-11-specimen-isolation/", import.meta.url),
);
const defaults = {
  win32: {
    profile: () => path.join(process.env.APPDATA, "Geoplanetical"),
    temp: () => path.join(process.env.LOCALAPPDATA, "Temp"),
  },
  darwin: {
    profile: () => path.join(os.homedir(), "Library/Application Support/Geoplanetical"),
    temp: () => process.env.TMPDIR,
  },
};

function fail(target, reason) {
  throw new Error(`${target}: ${reason}`);
}

function windowsInspect(targets, trees = []) {
  const script = `
    $ErrorActionPreference = 'Stop'
    $inputData = $env:GEOMODFORGE_INSPECT | ConvertFrom-Json
    function Inspect-Path($itemPath, $walk) {
      try { $item = Get-Item -LiteralPath $itemPath -Force }
      catch [System.Management.Automation.ItemNotFoundException] { return }
      if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) {
        throw "$itemPath has the ReparsePoint attribute"
      }
      if ($walk -and $item.PSIsContainer) {
        Get-ChildItem -LiteralPath $itemPath -Force | ForEach-Object { Inspect-Path $_.FullName $true }
      }
    }
    try {
      $inputData.targets | ForEach-Object { Inspect-Path $_ $false }
      $inputData.trees | ForEach-Object { Inspect-Path $_ $true }
    } catch { [Console]::Error.WriteLine($_.Exception.Message); exit 1 }
  `;
  try {
    execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], {
      env: { ...process.env, GEOMODFORGE_INSPECT: JSON.stringify({ targets, trees }) },
      stdio: ["ignore", "ignore", "pipe"],
      windowsHide: true,
    });
  } catch (error) {
    fail([...targets, ...trees].at(-1), error.stderr?.toString().trim() || error.message);
  }
}

function ancestors(target) {
  const parent = path.dirname(target);
  return parent === target ? [target] : [...ancestors(parent), target];
}

function checkedStat(target) {
  const stat = fs.lstatSync(target, { bigint: true, throwIfNoEntry: false });
  if (stat && !stat.isDirectory() && (!stat.isFile() || stat.nlink !== 1n)) {
    fail(target, "expected a directory or a regular file with one link");
  }
  return stat;
}

function describe(target, role, owner) {
  let canonical;
  let existing;
  let stat;
  for (const part of ancestors(target)) {
    stat = checkedStat(part);
    if (stat) {
      canonical = fs.realpathSync.native(part);
      existing = { path: canonical, volumeId: String(stat.dev), fileId: String(stat.ino) };
    } else {
      canonical = path.join(canonical, path.basename(part));
    }
  }
  return {
    path: canonical,
    role,
    owner,
    ...(stat
      ? { volumeId: existing.volumeId, fileId: existing.fileId }
      : { checkedParent: existing }),
  };
}

function overlap(left, right) {
  const first = left.path.toLowerCase();
  const second = right.path.toLowerCase();
  return (
    first === second ||
    first.startsWith(second + path.sep) ||
    second.startsWith(first + path.sep) ||
    (left.fileId !== undefined && left.volumeId === right.volumeId && left.fileId === right.fileId)
  );
}

function* walk(target) {
  const stat = checkedStat(target);
  if (!stat) return;
  yield [target, stat];
  if (stat.isDirectory()) {
    for (const name of fs.readdirSync(target).sort()) yield* walk(path.join(target, name));
  }
}

function preflight(protectedPaths, candidates) {
  const targets = [
    ...new Set([...protectedPaths, ...candidates].flatMap(({ target }) => ancestors(target))),
  ];
  windowsInspect(
    targets,
    candidates.map(({ target }) => target),
  );
  const protectedRoots = protectedPaths.map(({ target, role, owner }) =>
    describe(target, role, owner),
  );
  const writableRoots = candidates.map(({ target, role }) =>
    describe(target, role, os.userInfo().username),
  );
  for (const root of writableRoots) {
    for (const protectedRoot of protectedRoots) {
      if (overlap(root, protectedRoot))
        fail(root.path, `overlaps protected path ${protectedRoot.path}`);
    }
    for (const [target, stat] of walk(root.path)) {
      if (
        protectedRoots.some(
          (entry) => entry.volumeId === String(stat.dev) && entry.fileId === String(stat.ino),
        )
      ) {
        fail(target, "matches a protected file identity");
      }
    }
  }
  return { protectedRoots, writableRoots };
}

function hash(target) {
  const digest = createHash("sha256");
  const fd = fs.openSync(target, "r");
  try {
    const buffer = Buffer.allocUnsafe(1024 * 1024);
    for (let size = fs.readSync(fd, buffer); size; size = fs.readSync(fd, buffer)) {
      digest.update(buffer.subarray(0, size));
    }
  } finally {
    fs.closeSync(fd);
  }
  return digest.digest("hex");
}

function readInventory() {
  const entries = new Map();
  for (const line of fs.readFileSync(inventory, "utf8").trimEnd().split(/\r?\n/)) {
    const match = /^([a-f0-9]{64}) {2}(\d+) {2}((?:game|manifest)\/[^\\:]+)$/.exec(line);
    if (!match) fail(inventory, `invalid entry ${line}`);
    const [, digest, size, relative] = match;
    const key = relative.toLowerCase();
    if (
      entries.has(key) ||
      relative
        .split("/")
        .some(
          (part) =>
            !part ||
            /[. ]$|[<>:"|?*]/.test(part) ||
            Array.from(part).some((char) => char.charCodeAt(0) < 32) ||
            /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(part),
        )
    )
      fail(inventory, `unsafe or duplicate path ${relative}`);
    entries.set(key, { relative, size: BigInt(size), digest });
  }
  if (entries.size !== 124 || !entries.has("game/geoplanetical.exe")) {
    fail(inventory, "expected 124 files including game/Geoplanetical.exe");
  }
  return entries;
}

function verifyCopy(run, entries) {
  const seen = new Set();
  for (const [target, stat] of [
    ...walk(path.join(run, "game")),
    ...walk(path.join(run, "manifest")),
  ]) {
    if (stat.isDirectory()) continue;
    const entry = entries.get(path.relative(run, target).split(path.sep).join("/").toLowerCase());
    if (!entry || stat.size !== entry.size || hash(target) !== entry.digest) {
      fail(target, "copy does not match master inventory");
    }
    const source = path.join(master, entry.relative);
    const sourceStat = checkedStat(source);
    if (!sourceStat?.isFile() || (stat.dev === sourceStat.dev && stat.ino === sourceStat.ino)) {
      fail(target, `expected a distinct file from ${source}`);
    }
    seen.add(entry);
  }
  for (const entry of entries.values()) {
    if (!seen.has(entry)) fail(path.join(run, entry.relative), "missing inventory file");
  }
  for (const name of ["profile", "manifest"]) {
    const target = path.join(run, name);
    if (!checkedStat(target)?.isDirectory()) fail(target, "expected directory");
  }
}

function snapshot(target) {
  return Array.from(walk(target), ([entry, stat]) => ({
    entry: path.relative(target, entry),
    size: String(stat.size),
    lastWrite: String(stat.mtimeNs),
    sha256: stat.isFile() ? hash(entry) : null,
  }));
}

function afterPreflight(protectedPaths, candidates, onPass) {
  const roots = preflight(protectedPaths, candidates);
  onPass(roots);
}

function protectedSnapshot(protectedPaths) {
  const roots = protectedPaths.filter(({ role }) => role !== "authorized-shared-temp");
  windowsInspect(
    roots.flatMap(({ target }) => ancestors(target)),
    roots.map(({ target }) => target),
  );
  return roots.map(({ target, role }) => ({
    target,
    role,
    entries: snapshot(target),
  }));
}

function testAlias(run, protectedPaths) {
  const fixture = fs.mkdtempSync(path.join(run, "alias-"));
  const standIn = path.join(fixture, "protected");
  const candidate = path.join(fixture, "candidate");
  const ordinary = path.join(fixture, "ordinary");
  const probe = path.join(standIn, "probe");
  fs.mkdirSync(standIn);
  fs.mkdirSync(ordinary);
  fs.writeFileSync(path.join(standIn, "sentinel"), "protected");
  const before = snapshot(standIn);
  const protectedSet = [...protectedPaths, { target: standIn, role: "stand-in", owner: "fixture" }];
  const check = (target, onPass) =>
    afterPreflight(protectedSet, [{ target, role: "candidate" }], onPass);
  check(ordinary, () => {});
  fs.symlinkSync(standIn, candidate, "junction");
  let spawnCalls = 0;
  let refusal;
  try {
    check(candidate, () => {
      spawnCalls++;
      fs.writeFileSync(path.join(candidate, "probe"), "", { flag: "wx" });
    });
  } catch (error) {
    if (!error.message.includes(candidate) || !error.message.includes("ReparsePoint")) throw error;
    refusal = error.message;
  } finally {
    fs.unlinkSync(candidate);
  }
  const after = snapshot(standIn);
  const probeCreated = fs.existsSync(probe);
  if (!refusal || probeCreated || spawnCalls || JSON.stringify(before) !== JSON.stringify(after)) {
    fail(candidate, "alias test failed");
  }
  return { ordinary, candidate, refusal, probeCreated, spawnCalls, before, after };
}

function main() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: { "run-id": { type: "string" }, "steam-root": { type: "string" } },
  });
  const [command] = positionals;
  if (
    positionals.length !== 1 ||
    !["prepare", "verify", "test-alias", "launch", "check-after"].includes(command)
  ) {
    fail("command", "expected prepare, verify, test-alias, launch or check-after");
  }
  const runId = values["run-id"];
  if (
    !runId ||
    !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(runId) ||
    /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])$/.test(runId)
  )
    fail("--run-id", "expected one kebab-case component");
  const steamArg = values["steam-root"];
  if (!steamArg || !path.isAbsolute(steamArg)) fail("--steam-root", "expected an absolute path");
  if (process.platform !== "win32") fail(process.platform, "only Windows is qualified");

  const steam = path.resolve(steamArg);
  const appManifest = path.resolve(steam, "../../appmanifest_940230.acf");
  const win = defaults.win32;
  const profile = win.profile();
  const temp = win.temp();
  const protectedPaths = [
    { target: steam, role: "steam-install", owner: "Steam" },
    { target: appManifest, role: "steam-appmanifest", owner: "Steam" },
    { target: master, role: "clean-master", owner: "fixture" },
    { target: inventory, role: "master-inventory", owner: "fixture" },
    { target: profile, role: "real-profile", owner: os.userInfo().username },
    { target: temp, role: "authorized-shared-temp", owner: os.userInfo().username },
  ].map((entry) => ({ ...entry, target: path.resolve(entry.target) }));
  const candidates = [
    { target: path.resolve(fixtures, runId), role: "run" },
    { target: path.resolve(evidenceBase, runId), role: "evidence" },
  ];
  const roots = preflight(protectedPaths, candidates);
  const [run, evidence] = roots.writableRoots.map((root) => root.path);
  if (overlap(...roots.writableRoots)) fail(evidence, `overlaps run path ${run}`);
  for (const target of [steam, master]) {
    if (!checkedStat(target)?.isDirectory()) fail(target, "expected directory");
  }
  if (!checkedStat(appManifest)?.isFile()) fail(appManifest, "expected Steam app manifest");

  const entries = readInventory();
  windowsInspect([], [path.join(master, "game"), path.join(master, "manifest")]);
  if (command === "prepare") {
    if (fs.existsSync(run) || fs.existsSync(evidence))
      fail(run, `expected fresh run and evidence paths (${evidence})`);
    fs.mkdirSync(run);
    for (const name of ["game", "profile", "manifest"]) fs.mkdirSync(path.join(run, name));
    for (const { relative, size } of entries.values()) {
      const source = path.join(master, relative);
      const stat = checkedStat(source);
      if (!stat?.isFile() || stat.size !== size)
        fail(source, "source does not match inventory size");
      const destination = path.join(run, relative);
      fs.mkdirSync(path.dirname(destination), { recursive: true });
      fs.copyFileSync(source, destination, fs.constants.COPYFILE_EXCL);
    }
  }
  verifyCopy(run, entries);
  fs.mkdirSync(evidence, { recursive: true });
  const write = (name, data) => fs.writeFileSync(path.join(evidence, name), data);
  const json = (data) => `${JSON.stringify(data, null, 2)}\n`;
  if (command === "launch") {
    const expectedTemp = fs.realpathSync.native(temp);
    const actualTemp = path.resolve(os.tmpdir());
    windowsInspect(ancestors(actualTemp));
    const resolvedTemp = fs.realpathSync.native(actualTemp);
    if (expectedTemp.toLowerCase() !== resolvedTemp.toLowerCase()) {
      fail(resolvedTemp, `expected authorized Windows temp ${expectedTemp}`);
    }
    const executable = path.join(run, "game", "Geoplanetical.exe");
    const cwd = path.dirname(executable);
    const args = [`--user-data-dir=${path.join(run, "profile")}`];
    fs.writeFileSync(
      path.join(evidence, "protected-before.json"),
      json(protectedSnapshot(protectedPaths)),
      { flag: "wx" },
    );
    fs.writeFileSync(
      path.join(evidence, "launch.json"),
      json({ executable, cwd, args, temp: resolvedTemp }),
      { flag: "wx" },
    );
    afterPreflight(protectedPaths, candidates, ({ writableRoots }) => {
      if (writableRoots[0].path !== run || writableRoots[1].path !== evidence) {
        fail(run, "canonical paths changed before launch");
      }
      const result = spawnSync(executable, args, { cwd, stdio: "inherit" });
      if (result.error || result.status !== 0) {
        fail(executable, result.error?.message ?? `exit status ${result.status ?? result.signal}`);
      }
    });
  } else if (command === "check-after") {
    const beforePath = path.join(evidence, "protected-before.json");
    const before = JSON.parse(fs.readFileSync(beforePath, "utf8"));
    const after = protectedSnapshot(protectedPaths);
    write("protected-after.json", json(after));
    for (const [index, root] of after.entries()) {
      if (JSON.stringify(root) !== JSON.stringify(before[index])) {
        fail(root.target, "protected snapshot changed");
      }
    }
  } else if (command === "test-alias") {
    write("alias-check.json", `${JSON.stringify(testAlias(run, protectedPaths), null, 2)}\n`);
  } else {
    roots.writableRoots = [
      ...candidates,
      ...["game", "profile", "manifest"].map((name) => ({
        target: path.join(run, name),
        role: name,
      })),
      ...["mods", "saves", "logs", "Cache", "Code Cache", "GPUCache"].map((name) => ({
        target: path.join(run, "profile", name),
        role: "profile-data",
      })),
    ].map(({ target, role }) => describe(target, role, os.userInfo().username));
    write("roots.json", `${JSON.stringify(roots, null, 2)}\n`);
    write(
      "copy.sha256",
      Array.from(
        entries.values(),
        ({ digest, size, relative }) => `${digest}  ${size}  ${relative}\n`,
      ).join(""),
    );
  }
  console.log(`${command}: verified ${entries.size} files in ${run}`);
}

try {
  main();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
