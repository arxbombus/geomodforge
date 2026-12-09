import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { cp, mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, join, relative, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { setTimeout as delay } from "node:timers/promises";
import { isDeepStrictEqual, promisify } from "node:util";
import { inflateRawSync, inflateSync, zstdDecompressSync } from "node:zlib";
import {
  bindingArtifact,
  frameworkConsent,
  ipcOperation,
  launchCarrier,
  macBuild,
  macRolePaths,
  nativePackage,
  pairingRecord,
  qualificationFixture,
  qualificationObservation,
  qualificationRunnerOption,
  qualificationSignal,
  readRecord,
  realmId,
  rendererBridgeKey,
  rendererLinkage,
  rendererOutlet,
  rendererRoleRows,
  runtimeRealms,
  treasuryCommand,
} from "@geomodforge/contracts";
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
import { fixedPath } from "./paths.ts";
import { startupCase, withReceiptFault } from "./receipt-faults.ts";
import { teardownStatus, type trialTeardown, withInstalledSpecimen } from "./trial.ts";

const probe = {
  mode: "probe",
  matrix: "matrix",
  inert: "inert",
  evidence: { probe: "probe.json", matrix: "evidence.json" },
  flags: {
    profile: "--user-data-dir",
    debugAddress: "--remote-debugging-address=127.0.0.1",
    debugPort: "--remote-debugging-port=0",
    logging: "--enable-logging=stderr",
  },
  steam: {
    process: "steam_osx",
    log: "Library/Application Support/Steam/logs/connection_log.txt",
    appId: "steam_appid.txt",
  },
  diagnosticsFile: "geoplanetical.log",
  portFile: "DevToolsActivePort",
  targets: "/json/list",
  cdp: {
    evaluate: "Runtime.evaluate",
    page: "page",
    gameDocument: "/renderer/index.html",
  },
  controls: {
    campaign: "body:not(:has(#loading)) #screen-menu.active #btn-new",
    country: "#screen-setup.active #setup-list .setup-item",
    countryName: ".si-name",
    countrySearch: "#screen-setup.active #setup-search",
    start: "#screen-setup.active #btn-start",
    specimenCountry: "Canada",
    manage: "body:not(:has(#loading)) #screen-menu.active #btn-mods",
    campaignMenu: "body:not(:has(#loading)) #screen-game.active #hud-settings",
    campaignManage: "#pause-overlay:not(.hidden) #po-mods",
  },
  manager: {
    root: "#mods-overlay",
    rows: "button.mods-row",
    rowTitle: ".k-card-title",
    nativeTrust: 'button[data-action="trust"]',
    close: 'button[data-action="close"]',
    modsFolder: "mods",
    settings: "mods.json",
    trusted: "trusted",
  },
} as const;
const run = promisify(execFile);

async function steamAuthenticated() {
  await run("/usr/bin/pgrep", ["-x", probe.steam.process]);
  const log = await readFile(join(homedir(), probe.steam.log), "utf8");
  if (!hasSteamLogon(log)) throw new Error("Steam connection log has no current successful logon.");
}

type control = Exclude<
  keyof typeof probe.controls,
  "countryName" | "specimenCountry" | "countrySearch"
>;

async function clickControl(
  socket: WebSocket,
  control: control,
  signal: AbortSignal,
  country?: string,
) {
  const expression = `(() => {
    const country = ${JSON.stringify(country ?? null)};
    if (country) {
      const search = document.querySelector(${JSON.stringify(probe.controls.countrySearch)});
      if (search && search.value !== country) {
        search.value = country;
        search.dispatchEvent(new Event("input", { bubbles: true }));
      }
    }
    const matches = [...document.querySelectorAll(${JSON.stringify(probe.controls[control])})].filter(
      (node) => node.getClientRects().length && !node.disabled &&
        getComputedStyle(node).visibility === "visible" &&
        (!country || node.querySelector(${JSON.stringify(probe.controls.countryName)})?.textContent === country)
    );
    if (matches.length !== 1) return false;
    matches[0].click();
    return true;
  })()`;
  await waitForRenderer(socket, expression, control, signal);
}

let requestId = 0;

function evaluateRenderer(socket: WebSocket, expression: string, signal: AbortSignal) {
  return sendCdp(socket, probe.cdp.evaluate, { expression, returnByValue: true }, signal);
}

function sendCdp(
  socket: WebSocket,
  method: typeof probe.cdp.evaluate,
  params: Record<string, unknown>,
  signal: AbortSignal,
  timeoutMs = 2000,
) {
  const id = ++requestId;
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]);
  return new Promise<unknown>((resolve, reject) => {
    deadline.throwIfAborted();
    function cleanup() {
      socket.removeEventListener("message", receive);
      deadline.removeEventListener("abort", abort);
    }
    function abort() {
      cleanup();
      reject(deadline.reason);
    }
    function receive(event: MessageEvent) {
      const reply = JSON.parse(String(event.data));
      if (reply.id !== id) return;
      cleanup();
      if (reply.error || reply.result?.exceptionDetails) {
        reject(
          new Error(
            reply.result?.exceptionDetails?.exception?.description?.split("\n")[0] ??
              reply.error?.message ??
              "CDP could not evaluate the expected renderer control.",
          ),
        );
        return;
      }
      resolve(reply.result?.result?.value);
    }
    deadline.addEventListener("abort", abort, { once: true });
    socket.addEventListener("message", receive);
    try {
      socket.send(
        JSON.stringify({
          id,
          method,
          params,
        }),
      );
    } catch (error) {
      cleanup();
      reject(error);
    }
  });
}

async function waitForRenderer(
  socket: WebSocket,
  expression: string,
  control: string,
  signal: AbortSignal,
  attempts = 90,
) {
  for (let attempt = 0; attempt < attempts; attempt++) {
    if ((await evaluateRenderer(socket, expression, signal)) === true) return;
    await delay(1000, undefined, { signal });
  }
  throw new Error(`The expected visible control (${control}) was not accessible through CDP.`);
}

type launchObservation = {
  pidVerified: boolean;
  portVerified: boolean;
  entries: launchEntry[];
  diagnostics: observedSignal[];
};

function launchObservation(): launchObservation {
  return { pidVerified: false, portVerified: false, entries: [], diagnostics: [] };
}

async function verifyClosed(pid: number, profile: string, port: number | undefined) {
  if (port || (await readFile(join(profile, probe.portFile)).catch(() => undefined)))
    throw new Error("The debug-closed profile exposed a debugger port.");
  const listeners = await run("/usr/sbin/lsof", [
    "-nP",
    "-a",
    "-p",
    String(pid),
    "-iTCP",
    "-sTCP:LISTEN",
  ])
    .then(({ stdout }) => stdout)
    .catch((error: { code?: number; stderr?: string }) => {
      if (error.code === 1 && !error.stderr) return "";
      throw error;
    });
  if (listeners.trim()) throw new Error("The debug-closed game PID is listening on TCP.");
}

const operator = {
  readyEnvironment: "GEOMODFORGE_QUALIFICATION_OPERATOR_READY",
  input: "operator-input",
  ready: "ready",
  title: "Geo ModForge qualification",
  campaign:
    "On the game title screen, click New Game, select Canada, then click Start. Pause once the campaign opens.",
  openFirst: (owner: string) =>
    `Click the campaign HUD gear icon, choose Manage mods in the pause menu, then open ${owner}.`,
  switchOwner: (owner: string) => `Select ${owner} in Manage mods.`,
  counter: (owner: string) =>
    `On the ${owner} page, click the button showing 0 once, next to '${qualificationFixture.read}'. It should change to 1.`,
  timeoutMs: 600_000,
  script: `
    on run argv
      set instruction to item 1 of argv
      set heading to item 2 of argv
      display notification instruction with title heading
      display dialog instruction with title heading buttons {"OK"} default button "OK" giving up after 15
    end run
  `,
} as const;

type operatorGesture = {
  instruction: string;
  witness: (signal: AbortSignal) => Promise<void>;
};

function numberedInstructions(steps: readonly Pick<operatorGesture, "instruction">[]) {
  return steps.map(({ instruction }, index) => `${index + 1}. ${instruction}`).join("\n");
}

async function waitForOperator(
  signal: AbortSignal,
  steps: readonly Pick<operatorGesture, "instruction">[] = [{ instruction: operator.campaign }],
) {
  if (process.env[operator.readyEnvironment] === operator.ready) return;
  const terminal = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const reply = await terminal.question(
      `Ready for operator steps?\n${numberedInstructions(steps)}\nType ${operator.ready} to launch.\n`,
      { signal },
    );
    if (reply.trim() !== operator.ready) throw new Error("Operator readiness was not confirmed.");
  } finally {
    terminal.close();
  }
}

async function promptOperator(instruction: string, signal: AbortSignal) {
  await run("/usr/bin/osascript", ["-e", operator.script, instruction, operator.title], {
    signal,
    timeout: 25_000,
  });
}

async function observeOperatorGestures(
  gestures: readonly operatorGesture[],
  signal: AbortSignal,
  startup?: startupCase,
) {
  await promptOperator(
    `Operator steps for this launch\n\n${numberedInstructions(gestures)}`,
    signal,
  );
  for (const { instruction, witness } of gestures) {
    evidence.stoppedAt = instruction;
    const step = {
      input: operator.input,
      instruction,
      ...(startup ? { startup } : {}),
      verified: false,
    };
    evidence.operatorSteps.push(step);
    const completed = new AbortController();
    const stepSignal = AbortSignal.any([
      signal,
      completed.signal,
      AbortSignal.timeout(operator.timeoutMs),
    ]);
    try {
      await Promise.all([promptOperator(instruction, stepSignal), witness(stepSignal)]);
      step.verified = true;
    } finally {
      completed.abort();
    }
  }
}

function launchRow(line: string): launchObservation["entries"][number] | undefined {
  const tag = line.indexOf(launchCarrier.diagnostic);
  if (tag < 0) return;
  const json = /\{.*\}/.exec(line.slice(tag));
  if (!json) return;
  try {
    const { endpoint, preload, main, launchId, journalSha256, attached } = JSON.parse(json[0]);
    return { endpoint, preload, main, launchId, journalSha256, attached };
  } catch {
    // Native diagnostics may contain truncated lines.
  }
}

type observedSignal = qualificationSignal & { launchId: string };

function qualificationRow(line: string): observedSignal | undefined {
  const tag = line.indexOf(qualificationSignal.tag);
  if (tag < 0) return;
  const value = readRecord(
    JSON.parse(/\{.*\}/.exec(line.slice(tag + qualificationSignal.tag.length))?.[0] ?? "null"),
  );
  if (!value || typeof value.launchId !== "string") return;
  const { launchId } = value;
  if (value.kind === qualificationSignal.devTools && typeof value.open === "boolean")
    return { kind: value.kind, launchId, open: value.open };
  if (
    (value.kind === qualificationSignal.evaluation ||
      value.kind === qualificationSignal.registration) &&
    (value.realm === realmId.renderer || value.realm === realmId.worker) &&
    typeof value.owner === "string" &&
    typeof value.bytes === "number" &&
    typeof value.sha256 === "string" &&
    Array.isArray(value.registrations) &&
    value.registrations.every((name) => typeof name === "string")
  )
    return {
      kind: value.kind,
      launchId,
      realm: value.realm,
      owner: value.owner,
      bytes: value.bytes,
      sha256: value.sha256,
      registrations: value.registrations,
    };
  if (value.kind === qualificationSignal.admission && Array.isArray(value.rows)) {
    const rows = value.rows.flatMap((entry: unknown) => {
      const row = readRecord(entry);
      if (!row) return [];
      const { id, version, approvalRequired, admitted } = row;
      if (
        typeof id !== "string" ||
        typeof version !== "string" ||
        typeof approvalRequired !== "boolean" ||
        typeof admitted !== "boolean"
      )
        return [];
      return [{ id, version, approvalRequired, admitted }];
    });
    if (rows.length === value.rows.length) return { kind: value.kind, launchId, rows };
  }
  if (
    value.kind === qualificationSignal.supply &&
    (typeof value.connectionId === "string" || value.connectionId === null) &&
    Array.isArray(value.owners) &&
    value.owners.every((owner) => typeof owner === "string")
  )
    return { kind: value.kind, launchId, connectionId: value.connectionId, owners: value.owners };
  if (
    value.kind === qualificationSignal.mount &&
    typeof value.owner === "string" &&
    typeof value.revision === "number" &&
    typeof value.paired === "boolean" &&
    Array.isArray(value.roles)
  ) {
    const roles = value.roles.flatMap((entry: unknown) => {
      const role = readRecord(entry);
      const { path, bytes, sha256 } = role ?? {};
      return typeof path === "string" && typeof bytes === "number" && typeof sha256 === "string"
        ? [{ path, bytes, sha256 }]
        : [];
    });
    if (roles.length === value.roles.length)
      return {
        kind: value.kind,
        launchId,
        owner: value.owner,
        revision: value.revision,
        paired: value.paired,
        roles,
      };
  }
}

async function refreshEvaluationSignals(
  observation: launchObservation,
  log: string,
  realm: typeof realmId.renderer | typeof realmId.worker,
  requiredLaunch?: string,
) {
  const available = await fixedPath(log, "trial", false).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
  });
  const read = async () => {
    if (!available) throw Object.assign(new Error("Missing evaluator log"), { code: "ENOENT" });
    return readFile(log, "utf8");
  };
  if (!available && !requiredLaunch) return;
  const contents = requiredLaunch ? await requireRendererLog(read, requiredLaunch) : await read();
  const rows = contents.split("\n").flatMap((line) => {
    const row = qualificationRow(line);
    return row && "realm" in row && row.realm === realm ? [row] : [];
  });
  observation.diagnostics = observation.diagnostics
    .filter((row) => !("realm" in row && row.realm === realm))
    .concat(rows);
}

async function expectHandshake(
  observation: launchObservation,
  log: string,
  signal: AbortSignal,
  timeoutMs = 45_000,
  attached = true,
) {
  const deadline = performance.now() + timeoutMs;
  while (performance.now() < deadline) {
    const available = await fixedPath(log, "trial", false).catch((error: unknown) => {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    });
    if (available) {
      const lines = (await readFile(log, "utf8")).split("\n");
      const workers = lines.flatMap((line) => {
        const row = launchRow(line);
        return row?.endpoint?.realm === realmId.worker ? [row] : [];
      });
      if (workers.length > 0 && observation.entries.length > 0) {
        observation.entries.push(...workers);
        break;
      }
    }
    await delay(1000, undefined, { signal });
  }
  verifyLaunchPair(observation.entries, attached);
}

const [mode, ...args] = process.argv.slice(2);
if (mode !== probe.mode && mode !== probe.matrix && mode !== probe.inert)
  throw new Error("Supply probe, matrix or inert mode and the approved specimen inputs.");
const evidencePath = resolve(
  import.meta.dirname,
  "../../.agent-workspace/architecture/phase-3/task-0167",
  mode === probe.mode ? probe.evidence.probe : probe.evidence.matrix,
);
const consentInput = {
  accessibility: "native-ax-press",
  operator: operator.input,
} as const;

const inspectionStage = {
  beforeList: "before-list",
  afterList: "after-list",
  inspected: "inspected",
  cancelled: "cancelled",
} as const;

const repository = resolve(import.meta.dirname, "../..");
const evidence = {
  target: macBuild,
  sourceRevision: undefined as string | undefined,
  lockSha256: undefined as string | undefined,
  baselineSha256: args[2],
  verdict: "blocked",
  stoppedAt: "specimen setup",
  debugOpen: launchObservation(),
  debugClosed: launchObservation(),
  operatorSteps: [] as {
    input: typeof operator.input;
    instruction: operatorGesture["instruction"];
    startup?: startupCase;
    verified: boolean;
  }[],
  startup: {} as Partial<Record<startupCase, launchObservation>>,
  frameAuthorization: { kind: qualificationObservation.syntheticFrame },
  ordinary: undefined as
    | { kind: typeof qualificationObservation.live; rows: fixtureRow[]; launch: launchObservation }
    | undefined,
  ac5Refresh: undefined as
    | {
        composition: Awaited<ReturnType<typeof fingerprintComposition>>;
        fixtures: Awaited<ReturnType<typeof compileFixtures>>;
        positive: launchObservation;
        teardown: trialTeardown;
      }
    | undefined,
  treasury: undefined as Awaited<ReturnType<typeof measureTreasury>> | undefined,
  inertInspection: undefined as launchObservation | undefined,
  inertSnapshots: [] as {
    stage: (typeof inspectionStage)[keyof typeof inspectionStage];
    owner?: string;
    readiness: {
      kind: typeof qualificationSignal.rendererReadiness;
      realm: typeof realmId.renderer;
      launchId: string;
    };
    counts: { owner: string; realm: string; evaluations: number; registrations: number }[];
    inventories: { owner: string; files: Awaited<ReturnType<typeof inventoryFixture>> }[];
  }[],
  replacement: undefined as { revision: number; rows: fixtureRow[] } | undefined,
  foreignProfile: undefined as launchObservation | undefined,
  withdrawn: undefined as
    | { owner: string; rows: fixtureRow[]; restart: launchObservation }
    | undefined,
  frameworkConsent: [] as {
    owner: string;
    choice: typeof frameworkConsent.cancel | typeof frameworkConsent.confirm;
    input: (typeof consentInput)[keyof typeof consentInput];
  }[],
  nativeTrust: [] as { owner: string; version: string }[],
  fixtures: undefined as Awaited<ReturnType<typeof compileFixtures>> | undefined,
  cleanup: teardownStatus.pending as string,
  teardown: undefined as trialTeardown | undefined,
  composition: undefined as Awaited<ReturnType<typeof fingerprintComposition>> | undefined,
};
type specimen = Parameters<Parameters<typeof withInstalledSpecimen>[1]>[0];
type compositionArtifacts = Parameters<NonNullable<Parameters<typeof withInstalledSpecimen>[2]>>[0];

async function fingerprintComposition({
  packPath,
  reportPath,
  realmDirectory,
  imagePath,
}: compositionArtifacts) {
  const hash = async (path: string) => sha256(await readFile(path));
  const linkage = join(realmDirectory, rendererLinkage.directory);
  return {
    pack: await hash(packPath),
    report: await hash(reportPath),
    image: await hash(imagePath),
    linkage: {
      worker: await hash(join(linkage, nativePackage.worker)),
      renderer: await hash(join(linkage, rendererLinkage.manifest)),
    },
    realms: Object.fromEntries(
      await Promise.all(
        runtimeRealms.map(async (realm) => [
          realm,
          await hash(join(realmDirectory, `${realm}${bindingArtifact.realmScript}`)),
        ]),
      ),
    ),
  };
}

const qualificationFixtures = {
  firstProfile: "profile-a",
  secondProfile: "profile-b",
  treasuryProfile: "profile-treasury",
  primary: "qualification-css-owner",
  secondary: "qualification-js-owner",
  script: "scripts/build-qualification-mod.ts",
  replacement: "qualification-replacement",
} as const;

async function inventoryFixture(root: string) {
  await fixedPath(root, "trial", true);
  const files = [];
  for (const entry of await readdir(root, { recursive: true, withFileTypes: true })) {
    if (entry.isDirectory()) continue;
    if (!entry.isFile()) throw new Error("Expected only files in the qualification fixture.");
    const path = join(entry.parentPath, entry.name);
    await fixedPath(path, "trial", false);
    const bytes = await readFile(path);
    files.push({ path: relative(root, path), sizeBytes: bytes.length, sha256: sha256(bytes) });
  }
  return files.sort((a, b) => (a.path < b.path ? -1 : Number(a.path > b.path)));
}

async function compileFixtures({ workspace, realmDirectory, runScript }: compositionArtifacts) {
  const build = async (
    owner: (typeof qualificationFixtures)["primary" | "secondary" | "replacement"],
    options: string[],
  ) => {
    const root = join(workspace, owner);
    await runScript(qualificationFixtures.script, [realmDirectory, root, ...options]);
    const files = await inventoryFixture(root);
    const manifest = readRecord(
      JSON.parse(await readFile(join(root, nativePackage.manifest), "utf8")),
    );
    const { id, version, name } = manifest ?? {};
    if (typeof id !== "string" || typeof version !== "string" || typeof name !== "string")
      throw new Error("The compiled owner has no native identity.");
    return { owner, id, version, name, files };
  };
  return {
    primary: await build(qualificationFixtures.primary, []),
    replacement: await build(qualificationFixtures.replacement, [qualificationRunnerOption.noCss]),
    secondary: await build(qualificationFixtures.secondary, [
      qualificationRunnerOption.secondOwner,
    ]),
  };
}

async function observeLaunch(
  { bundle, profile, scratch, signal }: specimen,
  debug: boolean,
  startup?: { scenario: startupCase; journalSha256: string; observation: launchObservation },
  driveRenderer?: (
    socket: WebSocket,
    pid: number,
    observeCampaign: () => Promise<void>,
    observation: launchObservation,
    logDirectory: string,
  ) => Promise<void>,
  closedGestures?: (
    directory: string,
    observation: launchObservation,
  ) => readonly operatorGesture[],
) {
  const observation =
    startup?.observation ??
    (driveRenderer ? launchObservation() : debug ? evidence.debugOpen : evidence.debugClosed);
  evidence.stoppedAt = "Steam connection precondition";
  await steamAuthenticated();
  const launchDirectory = await mkdtemp(join(scratch, debug ? "launch-open-" : "launch-closed-"));
  await writeFile(join(launchDirectory, probe.steam.appId), macBuild.store.appId, { flag: "wx" });
  const executable = join(bundle, macRolePaths.executable);
  await fixedPath(executable, "trial", false);
  evidence.stoppedAt = "starting the disposable executable";
  const profileArg = `${probe.flags.profile}=${profile}`;
  if (debug) {
    const previousPort = join(profile, probe.portFile);
    const verified = await fixedPath(previousPort, "trial", false).catch(
      (error: NodeJS.ErrnoException) => {
        if (error.code !== "ENOENT") throw error;
      },
    );
    if (verified) await rm(previousPort);
  }
  const logs = join(profile, basename(launchDirectory));
  await mkdir(logs, { recursive: true });
  const log = join(logs, probe.diagnosticsFile);
  const child = spawn(
    executable,
    debug
      ? [profileArg, probe.flags.debugAddress, probe.flags.debugPort, probe.flags.logging]
      : [profileArg, probe.flags.logging],
    {
      cwd: launchDirectory,
      env: { ...process.env, [launchCarrier.qualificationLogs]: logs },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  const { started, exited } = observeSpawn(child);
  let port: number | undefined;
  const observe = (stream: NodeJS.ReadableStream) => {
    let tail = "";
    stream.setEncoding("utf8");
    stream.on("data", (chunk: string) => {
      const lines = (tail + chunk).split("\n");
      tail = lines.pop() ?? "";
      for (const line of lines) {
        const ready = /DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//.exec(line);
        if (ready) port = Number(ready[1]);
        const row = launchRow(line);
        if (row?.endpoint?.realm === realmId.renderer) observation.entries.push(row);
        try {
          const diagnostic = qualificationRow(line);
          if (diagnostic && !("realm" in diagnostic)) observation.diagnostics.push(diagnostic);
        } catch {
          // A truncated diagnostic is not evidence.
        }
      }
    });
  };
  observe(child.stdout);
  observe(child.stderr);
  try {
    await started;
    await delay(1500, undefined, { signal });
    const { stdout } = await run("/bin/ps", ["-p", String(child.pid), "-o", "command="]);
    const pid = child.pid;
    if (!pid || !stdout.startsWith(executable) || !stdout.includes(profileArg))
      throw new Error("Launch PID does not identify the disposable executable and profile.");
    observation.pidVerified = true;
    if (!debug) {
      evidence.stoppedAt = "checking the debug-closed game for listening sockets";
      await verifyClosed(pid, profile, port);
      observation.portVerified = true;
      await observeOperatorGestures(
        [
          {
            instruction: operator.campaign,
            witness: async (stepSignal) => {
              await expectHandshake(
                observation,
                log,
                stepSignal,
                operator.timeoutMs,
                !startup || startup.scenario === startupCase.committed,
              );
              await verifyClosed(pid, profile, port);
              if (
                startup?.scenario === startupCase.committed &&
                observation.entries[0]?.journalSha256 !== startup.journalSha256
              )
                throw new Error("The observed journal digest differs from the disposable receipt.");
            },
          },
          ...(closedGestures?.(logs, observation) ?? []),
        ],
        signal,
        startup?.scenario,
      );
      return;
    }
    evidence.stoppedAt = "finding the disposable renderer CDP target";
    let endpoint: string | undefined;
    for (let attempt = 0; attempt < 30 && child.exitCode === null; attempt++) {
      if (!port) {
        const value = await readFile(join(profile, probe.portFile), "utf8").catch(() => "");
        const parsed = Number(value.split("\n")[0]);
        if (parsed > 0 && parsed <= 65_535) port = parsed;
      }
      if (port) {
        const response = await fetch(`http://127.0.0.1:${port}${probe.targets}`, {
          signal,
        }).catch(() => undefined);
        if (response?.ok) {
          const pages = (await response.json()) as {
            type: string;
            url: string;
            webSocketDebuggerUrl: string;
          }[];
          endpoint = pages.find(
            ({ type, url }) =>
              type === probe.cdp.page &&
              url.startsWith("file:") &&
              url.endsWith(probe.cdp.gameDocument),
          )?.webSocketDebuggerUrl;
          if (endpoint?.startsWith(`ws://127.0.0.1:${port}/`)) break;
          endpoint = undefined;
        }
      }
      await delay(1000, undefined, { signal });
    }
    if (!endpoint)
      throw new Error("No renderer target was found on the disposable launch's loopback CDP port.");
    observation.portVerified = true;
    const socket = new WebSocket(endpoint);
    try {
      await once(socket, "open", {
        signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
      });
      const observeCampaign = async () => {
        evidence.stoppedAt = "selecting the first campaign on the title screen via CDP";
        await clickControl(socket, "campaign", signal);
        evidence.stoppedAt = "selecting Canada on the campaign setup screen via CDP";
        await clickControl(socket, "country", signal, probe.controls.specimenCountry);
        evidence.stoppedAt = "starting the first campaign via CDP";
        await clickControl(socket, "start", signal);
        evidence.stoppedAt = "matching the renderer and first campaign worker launch decisions";
        await expectHandshake(observation, log, signal);
      };
      if (driveRenderer) await driveRenderer(socket, pid, observeCampaign, observation, logs);
      else await observeCampaign();
    } finally {
      socket.close();
    }
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGTERM");
    const forceExit = setTimeout(() => {
      if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
    }, 10_000);
    await exited;
    clearTimeout(forceExit);
    child.stdout.destroy();
    child.stderr.destroy();
    if (child.pid) {
      await refreshEvaluationSignals(observation, log, realmId.worker);
      await refreshEvaluationSignals(
        observation,
        join(logs, qualificationSignal.rendererLog),
        realmId.renderer,
      );
    }
    const previousPort = join(profile, probe.portFile);
    if (debug) {
      const verified = await fixedPath(previousPort, "trial", false).catch(
        (error: NodeJS.ErrnoException) => {
          if (error.code !== "ENOENT") throw error;
        },
      );
      if (verified) await rm(previousPort);
    }
  }
}

type compiledOwner = Awaited<ReturnType<typeof compileFixtures>>["primary"];

async function selectManagerOwner(socket: WebSocket, owner: compiledOwner, signal: AbortSignal) {
  const selector = `${probe.manager.root} ${probe.manager.rows}`;
  await waitForRenderer(
    socket,
    `(() => {
      const rows = [...document.querySelectorAll(${JSON.stringify(selector)})].filter((row) =>
        row.getClientRects().length && !row.disabled &&
        row.querySelector(${JSON.stringify(probe.manager.rowTitle)})?.textContent === ${JSON.stringify(owner.name)}
      );
      if (rows.length !== 1) return false;
      rows[0].click();
      return true;
    })()`,
    `Manage Mods row for ${owner.name}`,
    signal,
  );
}

async function grantNativeTrust(specimen: specimen, owners: readonly compiledOwner[]) {
  await observeLaunch(specimen, true, undefined, async (socket) => {
    evidence.stoppedAt = "opening Manage Mods to grant native code trust";
    await clickControl(socket, "manage", specimen.signal);
    for (const owner of owners) {
      evidence.stoppedAt = `granting native code trust for ${owner.name}`;
      await selectManagerOwner(socket, owner, specimen.signal);
      const selector = `${probe.manager.root} ${probe.manager.nativeTrust}`;
      await waitForRenderer(
        socket,
        `(() => {
          const button = document.querySelector(${JSON.stringify(selector)});
          if (!button?.getClientRects().length || button.disabled) return false;
          button.click();
          return true;
        })()`,
        `native code trust button for ${owner.name}`,
        specimen.signal,
      );
      const file = join(specimen.profile, probe.manager.settings);
      const wait = AbortSignal.any([specimen.signal, AbortSignal.timeout(20_000)]);
      for (;;) {
        const info = await fixedPath(file, "trial", false).catch((error: unknown) => {
          if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
        });
        const settings = info ? readRecord(JSON.parse(await readFile(file, "utf8"))) : undefined;
        if (readRecord(settings?.[probe.manager.trusted])?.[owner.id] === owner.version) break;
        await delay(250, undefined, { signal: wait });
      }
      evidence.nativeTrust.push({ owner: owner.id, version: owner.version });
    }
  });
}

async function consentKeys(profile: string) {
  const file = join(profile, frameworkConsent.store);
  try {
    await fixedPath(file, "trial", false);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
  const keys: unknown = JSON.parse(await readFile(file, "utf8"));
  if (!Array.isArray(keys) || !keys.every((key) => typeof key === "string"))
    throw new Error("The framework approval record is malformed.");
  return keys as string[];
}

type consentChoice = typeof frameworkConsent.cancel | typeof frameworkConsent.confirm;

async function frameworkButton(
  socket: WebSocket,
  title: typeof frameworkConsent.approve | typeof frameworkConsent.withdraw,
  signal: AbortSignal,
  click: boolean,
  attempts?: number,
) {
  const outlet = `[${rendererOutlet.attribute}="${rendererOutlet.value}"]`;
  await waitForRenderer(
    socket,
    `(() => {
      const buttons = [...document.querySelectorAll(${JSON.stringify(`${outlet} button`)})].filter(
        (button) => button.getClientRects().length && !button.disabled &&
          button.textContent === ${JSON.stringify(title)}
      );
      if (buttons.length !== 1) return false;
      if (${click}) buttons[0].click();
      return true;
    })()`,
    title,
    signal,
    attempts,
  );
}

async function openCampaignManager(socket: WebSocket, signal: AbortSignal) {
  evidence.stoppedAt = "waiting for the stock campaign controls";
  await clickControl(socket, "campaignMenu", signal);
  evidence.stoppedAt = "opening Manage mods from the campaign";
  await clickControl(socket, "campaignManage", signal);
}

async function compileConsentHelper(specimen: specimen) {
  const helper = join(specimen.scratch, "press-consent");
  const cache = join(specimen.scratch, "swift-consent-cache");
  await mkdir(cache);
  await run(
    "/usr/bin/swiftc",
    ["-module-cache-path", cache, join(import.meta.dirname, "press-consent.swift"), "-o", helper],
    { signal: specimen.signal, timeout: 120_000 },
  );
  await fixedPath(helper, "trial", false);
  return helper;
}

function isConsentAutomationFailure(error: unknown) {
  return [2, 3, 4].includes(Number((error as NodeJS.ErrnoException).code));
}

async function inspectAndApprove(
  specimen: specimen,
  owners: readonly compiledOwner[],
  helper: string,
  refreshOnly = false,
) {
  const actions = [frameworkConsent.cancel, frameworkConsent.confirm].flatMap((choice) =>
    owners.map((owner) => ({
      owner,
      choice,
      instruction: `Click ${choice} in the native Geo ModForge approval dialog for ${owner.name}.`,
    })),
  );
  let completed = 0;
  let useOperator = false;
  const launchApproval = () =>
    observeLaunch(specimen, true, undefined, async (socket, pid, campaign, observation, logs) => {
      evidence.inertInspection = observation;
      await campaign();
      const launch = observation.entries[0]?.launchId;
      const [admission] = observation.diagnostics.filter(
        (record) => record.kind === qualificationSignal.admission && record.launchId === launch,
      );
      const supply = observation.diagnostics.filter(
        (record) => record.kind === qualificationSignal.supply && record.launchId === launch,
      );
      const priorApproved = (await consentKeys(specimen.profile)).length;
      if (
        !launch ||
        admission?.kind !== qualificationSignal.admission ||
        admission.rows.length !== owners.length ||
        !owners.every((owner) =>
          admission.rows.some(
            (row) =>
              row.id === owner.id &&
              row.version === owner.version &&
              (row.approvalRequired || row.admitted),
          ),
        ) ||
        admission.rows.filter((row) => row.admitted).length !== priorApproved ||
        !supply.length
      )
        throw new Error("The restarted native trust or pre-list worker supply was not observed.");
      const readiness = {
        kind: qualificationSignal.rendererReadiness,
        realm: realmId.renderer,
        launchId: launch,
      } as const;
      const rendererLog = join(logs, qualificationSignal.rendererLog);
      if (priorApproved === 0) evidence.inertSnapshots.length = 0;
      function expectNoSupply() {
        if (
          observation.diagnostics.some(
            (record) =>
              record.kind === qualificationSignal.supply &&
              (record.launchId !== launch ||
                record.owners.length > 0 ||
                record.connectionId !== null),
          )
        )
          throw new Error("The unapproved inspection profile supplied framework worker code.");
      }
      const snapshot = async (
        stage: (typeof inspectionStage)[keyof typeof inspectionStage],
        selected?: compiledOwner,
      ) => {
        if (priorApproved !== 0) return;
        expectNoSupply();
        await refreshEvaluationSignals(
          observation,
          join(logs, probe.diagnosticsFile),
          realmId.worker,
        );
        await refreshEvaluationSignals(observation, rendererLog, realmId.renderer, launch);
        const counts = owners.flatMap(({ id }) =>
          [realmId.renderer, realmId.worker].map((realm) => ({
            owner: id,
            realm,
            evaluations: observation.diagnostics.filter(
              (row) =>
                row.kind === qualificationSignal.evaluation &&
                row.owner === id &&
                row.realm === realm,
            ).length,
            registrations: observation.diagnostics.filter(
              (row) =>
                row.kind === qualificationSignal.registration &&
                row.owner === id &&
                row.realm === realm,
            ).length,
          })),
        );
        if (counts.some(({ evaluations, registrations }) => evaluations || registrations))
          throw new Error("Inert inspection evaluated or registered fixture code.");
        if (
          observation.diagnostics.some(({ kind }) => kind === qualificationSignal.mount) ||
          (await fixtureRows(join(logs, qualificationFixture.log))).length
        )
          throw new Error("Inert inspection activated a fixture page.");
        const inventories = await Promise.all(
          owners.map(async (owner) => {
            const files = await inventoryFixture(
              join(specimen.profile, probe.manager.modsFolder, owner.owner),
            );
            if (!isDeepStrictEqual(files, owner.files))
              throw new Error("Inert inspection changed the staged fixture inventory.");
            return { owner: owner.id, files };
          }),
        );
        evidence.inertSnapshots.push({
          stage,
          ...(selected && { owner: selected.id }),
          inventories,
          counts,
          readiness,
        });
      };
      const readyAt = performance.now();
      await snapshot(inspectionStage.beforeList);
      const startAt = performance.now();
      await openCampaignManager(socket, specimen.signal);
      await snapshot(inspectionStage.afterList);
      const remaining = actions.slice(completed);
      const apply = async (
        { owner, choice, instruction }: (typeof actions)[number],
        signal: AbortSignal,
      ) => {
        await selectManagerOwner(socket, owner, signal);
        if (choice === frameworkConsent.cancel) await snapshot(inspectionStage.inspected, owner);
        const before = await consentKeys(specimen.profile);
        const key = JSON.stringify([
          specimen.profile,
          join(specimen.profile, probe.manager.modsFolder, owner.owner),
          owner.id,
          owner.version,
        ]);
        if (before.includes(key))
          throw new Error("The owner was approved before its consent step.");
        evidence.stoppedAt = instruction;
        await frameworkButton(socket, frameworkConsent.approve, signal, true);
        if (!useOperator) {
          try {
            await run(helper, [String(pid), choice, `${owner.id} ${owner.version}`], {
              signal,
              timeout: 15_000,
            });
          } catch (error) {
            if (!signal.aborted && isConsentAutomationFailure(error)) {
              useOperator = true;
            }
            throw error;
          }
        }
        await verifyConsentChoice(
          socket,
          { ...specimen, signal },
          choice,
          key,
          before,
          useOperator,
        );
        evidence.frameworkConsent.push({
          owner: owner.id,
          choice,
          input: useOperator ? consentInput.operator : consentInput.accessibility,
        });
        if (choice === frameworkConsent.cancel) await snapshot(inspectionStage.cancelled, owner);
        completed++;
        if (priorApproved === 0) expectNoSupply();
      };
      if (useOperator) {
        await observeOperatorGestures(
          remaining.map((action) => ({
            instruction: action.instruction,
            witness: (signal) => apply(action, signal),
          })),
          specimen.signal,
        );
      } else {
        for (const action of remaining) await apply(action, specimen.signal);
      }
      if (priorApproved === 0)
        await refreshEvaluationSignals(observation, rendererLog, realmId.renderer, launch);
      verifyObserverWindow({ launch, readyAt, startAt, endAt: performance.now() }, launch);
    });
  try {
    await launchApproval();
  } catch (error) {
    if (!useOperator || refreshOnly) throw error;
    evidence.stoppedAt = "waiting for operator readiness for the native confirmation dialogs";
    await waitForOperator(specimen.signal, actions.slice(completed));
    await launchApproval();
  }
}

async function verifyConsentChoice(
  socket: WebSocket,
  specimen: specimen,
  choice: consentChoice,
  key: string,
  before: string[],
  useOperator: boolean,
) {
  if (choice === frameworkConsent.cancel) {
    await frameworkButton(
      socket,
      frameworkConsent.approve,
      specimen.signal,
      false,
      useOperator ? operator.timeoutMs / 1000 : undefined,
    );
  } else {
    const wait = AbortSignal.any([
      specimen.signal,
      AbortSignal.timeout(useOperator ? operator.timeoutMs : 15_000),
    ]);
    while (!(await consentKeys(specimen.profile)).includes(key))
      await delay(250, undefined, { signal: wait });
  }
  const expected = choice === frameworkConsent.confirm ? [...before, key] : before;
  if (
    JSON.stringify((await consentKeys(specimen.profile)).sort()) !== JSON.stringify(expected.sort())
  )
    throw new Error("The persisted framework approvals did not match the native dialog choice.");
}

async function stageOwners(
  specimen: specimen,
  workspace: string,
  owners: readonly compiledOwner[],
) {
  const mods = join(specimen.profile, probe.manager.modsFolder);
  await mkdir(mods);
  await fixedPath(mods, "trial", true);
  for (const owner of owners) {
    const source = join(workspace, owner.owner);
    await fixedPath(source, "trial", true);
    const root = join(mods, owner.owner);
    await mkdir(root);
    for (const file of owner.files) {
      const target = join(root, file.path);
      const original = join(source, file.path);
      await fixedPath(original, "trial", false);
      await mkdir(join(target, ".."), { recursive: true });
      await cp(original, target, { errorOnExist: true, force: false });
      await fixedPath(target, "trial", false);
      const bytes = await readFile(target);
      if (bytes.length !== file.sizeBytes || sha256(bytes) !== file.sha256)
        throw new Error("The staged fixture did not match its independent inventory.");
    }
  }
}

type fixtureRow = {
  kind: string;
  owner: string;
  mountId: string;
  before: number | undefined;
  after: number | undefined;
};

async function fixtureRows(log: string) {
  const contents = await readFile(log, "utf8").catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
    return "";
  });
  return contents.split("\n").flatMap((line): fixtureRow[] => {
    if (!line.startsWith(qualificationFixture.tag)) return [];
    const value = readRecord(JSON.parse(line.slice(qualificationFixture.tag.length)));
    if (!value) return [];
    const { kind, owner, mountId, before, after } = value;
    if (
      typeof kind !== "string" ||
      typeof owner !== "string" ||
      typeof mountId !== "string" ||
      !mountId
    )
      return [];
    return [
      {
        kind,
        owner,
        mountId,
        before: typeof before === "number" ? before : undefined,
        after: typeof after === "number" ? after : undefined,
      },
    ];
  });
}

function mountAcknowledged(
  observation: launchObservation,
  owner: compiledOwner,
  revision: number,
  paired: boolean,
) {
  const launchId = observation.entries[0]?.launchId;
  const records = observation.diagnostics.filter(
    (record) =>
      record.kind === qualificationSignal.mount &&
      record.launchId === launchId &&
      record.owner === owner.id &&
      record.revision === revision &&
      record.paired === paired,
  );
  if (!records.length) return false;
  const [record] = records;
  if (records.length !== 1 || record?.kind !== qualificationSignal.mount)
    throw new Error("Expected exactly one acknowledged mount for the owner and revision.");
  const paths = new Set<string>(Object.values(rendererRoleRows).map(({ path }) => path));
  verifyRoleFingerprints(
    owner.files.filter(({ path }) => paths.has(path)),
    record.roles.map(({ path, bytes, sha256 }) => ({ path, sizeBytes: bytes, sha256 })),
  );
  return true;
}

async function observeOrdinary(
  specimen: specimen,
  primary: compiledOwner,
  secondary: compiledOwner,
) {
  const instructions = [
    operator.openFirst(primary.name),
    operator.counter(primary.name),
    operator.switchOwner(secondary.name),
    operator.counter(secondary.name),
  ] as const;
  await waitForOperator(specimen.signal, [
    { instruction: operator.campaign },
    ...instructions.map((instruction) => ({ instruction })),
  ]);
  await observeLaunch(specimen, false, undefined, undefined, (directory, launch) => {
    const log = join(directory, qualificationFixture.log);
    const snapshots: fixtureRow[] = [];
    evidence.ordinary = { kind: qualificationObservation.live, rows: snapshots, launch };
    const observe = (index: 0 | 1 | 2 | 3, check: (rows: fixtureRow[]) => boolean) => ({
      instruction: instructions[index],
      witness: async (signal: AbortSignal) => {
        for (;;) {
          const rows = await fixtureRows(log);
          snapshots.splice(0, snapshots.length, ...rows);
          if (check(rows)) return;
          await delay(250, undefined, { signal });
        }
      },
    });
    const mount = (rows: fixtureRow[], owner: compiledOwner) =>
      rows.find((row) => row.kind === qualificationFixture.mounted && row.owner === owner.id);
    const counter = (rows: fixtureRow[], owner: compiledOwner) =>
      rows.find(
        (row) =>
          row.kind === qualificationFixture.counter &&
          row.owner === owner.id &&
          row.mountId === mount(rows, owner)?.mountId &&
          row.before === 0 &&
          row.after === 1,
      );
    return [
      observe(0, (rows) => {
        const launchId = launch.entries[0]?.launchId;
        const supply = launch.diagnostics.find(
          (record) =>
            record.kind === qualificationSignal.supply &&
            record.launchId === launchId &&
            record.connectionId &&
            record.owners.length === 2 &&
            [primary.id, secondary.id].every((owner) => record.owners.includes(owner)),
        );
        return Boolean(
          supply && mount(rows, primary) && mountAcknowledged(launch, primary, 0, false),
        );
      }),
      observe(1, (rows) => {
        const increment = counter(rows, primary);
        return Boolean(
          increment &&
            rows
              .slice(rows.indexOf(increment) + 1)
              .some(
                (row) =>
                  row.kind === qualificationFixture.response && row.mountId === increment.mountId,
              ),
        );
      }),
      observe(2, (rows) => {
        const second = mount(rows, secondary);
        const retired = rows.findIndex(
          (row) =>
            row.kind === qualificationFixture.retired &&
            row.mountId === mount(rows, primary)?.mountId,
        );
        return Boolean(
          second &&
            retired >= 0 &&
            retired < rows.indexOf(second) &&
            mountAcknowledged(launch, secondary, 0, false),
        );
      }),
      observe(3, (rows) => {
        const first = counter(rows, primary);
        const second = counter(rows, secondary);
        if (!first || !second) return false;
        const responses = (entries: fixtureRow[]) =>
          entries
            .filter((row) => row.kind === qualificationFixture.response)
            .map((row) => row.mountId);
        const retirement = rows.findIndex((row) => row.kind === qualificationFixture.retired);
        const after = responses(rows.slice(rows.indexOf(second) + 1));
        if (after.length === 0) return false;
        verifyRetirement({
          previous: first.mountId,
          replacement: second.mountId,
          before: responses(rows.slice(rows.indexOf(first) + 1, retirement)),
          after,
          retired: rows
            .filter((row) => row.kind === qualificationFixture.retired)
            .map((row) => row.mountId),
        });
        return true;
      }),
    ];
  });
  const launch = evidence.ordinary?.launch;
  const decision = launch?.entries[0];
  const devTools = launch?.diagnostics.filter(
    (row) => row.kind === qualificationSignal.devTools && row.launchId === decision?.launchId,
  );
  if (
    !devTools?.length ||
    devTools.some((row) => row.kind === qualificationSignal.devTools && row.open)
  )
    throw new Error("The owned ordinary window did not prove DevTools stayed closed.");
  verifyEvaluators(launch, [primary, secondary]);
}

function verifyEvaluators(launch: launchObservation | undefined, owners: readonly compiledOwner[]) {
  const decision = launch?.entries[0];
  for (const owner of owners) {
    for (const realm of [realmId.renderer, realmId.worker]) {
      const path = realm === realmId.renderer ? rendererRoleRows.script.path : nativePackage.worker;
      const file = owner.files.find((file) => file.path === path);
      const expected = realm === realmId.renderer ? [path] : Object.values(treasuryCommand);
      const rows =
        launch?.diagnostics.filter(
          (row) =>
            (row.kind === qualificationSignal.evaluation ||
              row.kind === qualificationSignal.registration) &&
            row.owner === owner.id &&
            row.realm === realm &&
            row.launchId === decision?.launchId,
        ) ?? [];
      const [evaluation, registration] = rows;
      if (
        !file ||
        rows.length !== 2 ||
        evaluation?.kind !== qualificationSignal.evaluation ||
        registration?.kind !== qualificationSignal.registration ||
        ![evaluation, registration].every(
          (row) => row.bytes === file.sizeBytes && row.sha256 === file.sha256,
        ) ||
        !isDeepStrictEqual([...registration.registrations].sort(), expected.sort())
      )
        throw new Error(
          `The positive control did not prove exact ${realm} evaluation and registration for ${owner.id}: ${JSON.stringify(rows)}.`,
        );
    }
  }
}

async function waitForFixtureRows(
  log: string,
  signal: AbortSignal,
  check: (rows: fixtureRow[]) => boolean,
) {
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(30_000)]);
  for (;;) {
    const rows = await fixtureRows(log);
    if (check(rows)) return rows;
    await delay(250, undefined, { signal: deadline });
  }
}

async function withConsentLaunch(
  specimen: specimen,
  helper: string,
  owner: compiledOwner,
  instruction: string,
  observe: (
    socket: WebSocket,
    campaign: () => Promise<void>,
    observation: launchObservation,
    directory: string,
    confirm: (
      open: () => Promise<unknown>,
      witness: (signal: AbortSignal) => Promise<void>,
    ) => Promise<void>,
  ) => Promise<void>,
) {
  let operatorFallback = false;
  const launch = () =>
    observeLaunch(
      specimen,
      true,
      undefined,
      async (socket, pid, campaign, observation, directory) => {
        await observe(socket, campaign, observation, directory, async (open, witness) => {
          evidence.stoppedAt = instruction;
          if (operatorFallback) {
            await observeOperatorGestures(
              [
                {
                  instruction,
                  witness: async (signal) => {
                    await open();
                    await witness(signal);
                  },
                },
              ],
              specimen.signal,
            );
            return;
          }
          await open();
          try {
            await run(
              helper,
              [String(pid), frameworkConsent.confirm, `${owner.id} ${owner.version}`],
              {
                signal: specimen.signal,
                timeout: 15_000,
              },
            );
          } catch (error) {
            operatorFallback = !specimen.signal.aborted && isConsentAutomationFailure(error);
            throw error;
          }
          await witness(specimen.signal);
        });
      },
    );
  try {
    await launch();
  } catch (error) {
    if (!operatorFallback) throw error;
    await waitForOperator(specimen.signal, [{ instruction }]);
    await launch();
  }
}

function fixtureCounter(socket: WebSocket, signal: AbortSignal) {
  return waitForRenderer(
    socket,
    `(() => {
    const outlet = document.querySelector(${JSON.stringify(`[${rendererOutlet.attribute}="${rendererOutlet.value}"]`)});
    const buttons = [...(outlet?.querySelectorAll("*") ?? [])].flatMap(
      (node) => [...(node.shadowRoot?.querySelectorAll(${JSON.stringify(`button[aria-label=${JSON.stringify(qualificationFixture.counterLabel)}]`)}) ?? [])]);
    if (buttons.length !== 1) return false;
    buttons[0].click();
    return true;
  })()`,
    qualificationFixture.counterLabel,
    signal,
  );
}

async function observeReplacement(
  specimen: specimen,
  helper: string,
  owner: compiledOwner,
  workspace: string,
  replacementOwner: compiledOwner,
) {
  const replacement = join(workspace, replacementOwner.owner);
  if (replacementOwner.id !== owner.id || replacementOwner.version !== owner.version)
    throw new Error("The paired fixture was not built for the same owner.");
  await withConsentLaunch(
    specimen,
    helper,
    owner,
    `Click ${frameworkConsent.confirm} in the native Geo ModForge pairing dialog for ${owner.name}.`,
    async (socket, campaign, observation, directory, confirm) => {
      await campaign();
      await openCampaignManager(socket, specimen.signal);
      await selectManagerOwner(socket, owner, specimen.signal);
      const log = join(directory, qualificationFixture.log);
      const initial = await waitForFixtureRows(log, specimen.signal, (rows) =>
        rows.some(
          ({ kind, owner: id }) => kind === qualificationFixture.mounted && id === owner.id,
        ),
      );
      const previous = initial.find(({ kind }) => kind === qualificationFixture.mounted)?.mountId;
      if (!previous) throw new Error("The ordinary mount was missing before pairing.");
      await fixtureCounter(socket, specimen.signal);
      await waitForFixtureRows(log, specimen.signal, (rows) =>
        rows.some(
          ({ kind, mountId }) => kind === qualificationFixture.response && mountId === previous,
        ),
      );
      const bridge = `window[${JSON.stringify(rendererBridgeKey)}]`;
      const feed = join(specimen.profile, pairingRecord.directory);
      let invitationPath: string | undefined;
      await confirm(
        () =>
          evaluateRenderer(
            socket,
            `(() => {
          const bridge = ${bridge};
          void bridge[${JSON.stringify(ipcOperation.list)}]().then((rows) => {
            const row = rows.find((row) => row.id === ${JSON.stringify(owner.id)} && row.version === ${JSON.stringify(owner.version)});
            if (row) return bridge[${JSON.stringify(ipcOperation.pair)}](row.handle);
          }).catch(() => {});
          return true;
        })()`,
            specimen.signal,
          ),
        async (signal) => {
          const timeout = AbortSignal.any([signal, AbortSignal.timeout(30_000)]);
          while (!invitationPath) {
            const entries = await readdir(feed, { withFileTypes: true }).catch(
              (error: NodeJS.ErrnoException) => {
                if (error.code !== "ENOENT") throw error;
                return [];
              },
            );
            if (entries.length > 1)
              throw new Error("Multiple native pairing invitations appeared.");
            const entry = entries[0];
            if (entry?.isDirectory() && /^[a-zA-Z0-9-]+$/.test(entry.name)) {
              const candidate = join(feed, entry.name, pairingRecord.invitation);
              if (
                await fixedPath(candidate, "trial", false).catch((error: NodeJS.ErrnoException) => {
                  if (error.code !== "ENOENT") throw error;
                })
              )
                invitationPath = candidate;
            }
            if (!invitationPath) await delay(250, undefined, { signal: timeout });
          }
        },
      );
      if (!invitationPath) throw new Error("The approved pairing invitation did not appear.");
      const fields = pairingRecord.fields;
      const invite = readRecord(JSON.parse(await readFile(invitationPath, "utf8")));
      const pairingDirectory = join(invitationPath, "..");
      const id = invite?.[fields.id];
      const baseline = invite?.[fields.baseline];
      const scope = readRecord(invite?.[fields.scope]);
      if (id !== basename(pairingDirectory) || !scope || typeof baseline !== "string" || !baseline)
        throw new Error("The pairing invitation identity or baseline was invalid.");
      const revision = 1;
      const generation = join(pairingDirectory, `${pairingRecord.generation}${revision}`);
      await mkdir(generation);
      const scriptRole = rendererRoleRows.script;
      await cp(join(replacement, scriptRole.path), join(generation, scriptRole.basename), {
        errorOnExist: true,
        force: false,
      });
      await writeFile(
        join(generation, pairingRecord.snapshot),
        JSON.stringify({
          [fields.id]: id,
          [fields.baseline]: baseline,
          [fields.scope]: scope,
          [fields.revision]: revision,
          [fields.style]: false,
        }),
        { flag: "wx" },
      );
      const current = join(pairingDirectory, pairingRecord.current);
      const staged = `${current}.tmp`;
      await writeFile(staged, JSON.stringify({ [fields.revision]: revision }), { flag: "wx" });
      await rename(staged, current);
      const changed = await waitForFixtureRows(log, specimen.signal, (rows) =>
        rows.some(
          ({ kind, mountId, owner: id }) =>
            kind === qualificationFixture.mounted && mountId !== previous && id === owner.id,
        ),
      );
      const next = changed.find(
        ({ kind, mountId }) => kind === qualificationFixture.mounted && mountId !== previous,
      )?.mountId;
      if (!next) throw new Error("The paired replacement mount was missing.");
      await fixtureCounter(socket, specimen.signal);
      const rows = await waitForFixtureRows(log, specimen.signal, (rows) =>
        rows.some(
          ({ kind, mountId }) => kind === qualificationFixture.response && mountId === next,
        ),
      );
      const retired = rows.findIndex(({ kind }) => kind === qualificationFixture.retired);
      const responses = (entries: fixtureRow[]) =>
        entries
          .filter(({ kind }) => kind === qualificationFixture.response)
          .map(({ mountId }) => mountId);
      verifyRetirement({
        previous,
        replacement: next,
        before: responses(rows.slice(0, retired)),
        after: responses(rows.slice(retired + 1)),
        retired: rows
          .filter(({ kind }) => kind === qualificationFixture.retired)
          .map(({ mountId }) => mountId),
      });
      const acknowledgement = AbortSignal.any([specimen.signal, AbortSignal.timeout(15_000)]);
      while (!mountAcknowledged(observation, replacementOwner, revision, true))
        await delay(250, undefined, { signal: acknowledgement });
      evidence.replacement = { revision, rows };
    },
  );
}

function verifyOwnerAdmission(
  observation: launchObservation,
  owners: readonly { owner: compiledOwner; admitted: boolean }[],
) {
  const launchId = observation.entries[0]?.launchId;
  const records = observation.diagnostics.filter((record) => record.launchId === launchId);
  const admission = records.find((record) => record.kind === qualificationSignal.admission);
  const expectedSupply = owners
    .filter(({ admitted }) => admitted)
    .map(({ owner }) => owner.id)
    .sort();
  const supply = records.filter((record) => record.kind === qualificationSignal.supply);
  if (
    !launchId ||
    admission?.rows.length !== owners.length ||
    !owners.every(({ owner, admitted }) =>
      admission.rows.some(
        (row) =>
          row.id === owner.id &&
          row.version === owner.version &&
          row.admitted === admitted &&
          row.approvalRequired === !admitted,
      ),
    ) ||
    !supply.length ||
    supply.some(
      (record) =>
        Boolean(record.connectionId) !== Boolean(expectedSupply.length) ||
        JSON.stringify([...record.owners].sort()) !== JSON.stringify(expectedSupply),
    )
  )
    throw new Error("Profile admission and campaign supply did not match the expected owner set.");
}

async function observeForeignProfile(
  specimen: specimen,
  workspace: string,
  owners: readonly compiledOwner[],
) {
  const profile = join(specimen.scratch, qualificationFixtures.secondProfile);
  const isolated = { ...specimen, profile };
  await mkdir(profile);
  await stageOwners(isolated, workspace, owners);
  await grantNativeTrust(isolated, owners);
  await observeLaunch(isolated, true, undefined, async (socket, _pid, campaign, observation) => {
    await campaign();
    verifyOwnerAdmission(
      observation,
      owners.map((owner) => ({ owner, admitted: false })),
    );
    await openCampaignManager(socket, specimen.signal);
    for (const owner of owners) {
      await selectManagerOwner(socket, owner, specimen.signal);
      await frameworkButton(socket, frameworkConsent.approve, specimen.signal, false);
    }
    if (
      (await consentKeys(profile)).length ||
      observation.diagnostics.some(({ kind }) => kind === qualificationSignal.mount)
    )
      throw new Error("The independent profile admitted a fixture page without consent.");
    evidence.foreignProfile = observation;
  });
}

async function observeWithdrawal(
  specimen: specimen,
  helper: string,
  owner: compiledOwner,
  survivor: compiledOwner,
) {
  let retirement: fixtureRow[] = [];
  await withConsentLaunch(
    specimen,
    helper,
    owner,
    `Click ${frameworkConsent.confirm} in the native Geo ModForge withdrawal dialog for ${owner.name}.`,
    async (socket, campaign, observation, directory, confirm) => {
      await campaign();
      verifyOwnerAdmission(
        observation,
        [owner, survivor].map((owner) => ({ owner, admitted: true })),
      );
      await openCampaignManager(socket, specimen.signal);
      await selectManagerOwner(socket, owner, specimen.signal);
      const log = join(directory, qualificationFixture.log);
      const mounted = await waitForFixtureRows(log, specimen.signal, (rows) =>
        rows.some((row) => row.kind === qualificationFixture.mounted && row.owner === owner.id),
      );
      const prior = mounted.find((row) => row.kind === qualificationFixture.mounted)?.mountId;
      const before = await consentKeys(specimen.profile);
      const key = JSON.stringify([
        specimen.profile,
        join(specimen.profile, probe.manager.modsFolder, owner.owner),
        owner.id,
        owner.version,
      ]);
      if (!prior || !before.includes(key))
        throw new Error("The owner was not mounted and approved before withdrawal.");
      await confirm(
        () => frameworkButton(socket, frameworkConsent.withdraw, specimen.signal, true),
        async (signal) => {
          retirement = await waitForFixtureRows(log, signal, (rows) =>
            rows.some((row) => row.kind === qualificationFixture.retired && row.mountId === prior),
          );
          const expected = before.filter((entry) => entry !== key);
          if (
            JSON.stringify((await consentKeys(specimen.profile)).sort()) !==
            JSON.stringify(expected.sort())
          )
            throw new Error("Withdrawal did not remove just the mounted owner's approval.");
        },
      );
      await selectManagerOwner(socket, survivor, specimen.signal);
      await fixtureCounter(socket, specimen.signal);
      retirement = await waitForFixtureRows(log, specimen.signal, (rows) =>
        rows.some(
          (row) =>
            row.kind === qualificationFixture.counter &&
            row.owner === survivor.id &&
            row.before === 0 &&
            row.after === 1,
        ),
      );
    },
  );
  await observeLaunch(specimen, true, undefined, async (socket, _pid, campaign, observation) => {
    await campaign();
    verifyOwnerAdmission(observation, [
      { owner, admitted: false },
      { owner: survivor, admitted: true },
    ]);
    await openCampaignManager(socket, specimen.signal);
    await selectManagerOwner(socket, owner, specimen.signal);
    await frameworkButton(socket, frameworkConsent.approve, specimen.signal, false);
    evidence.withdrawn = { owner: owner.id, rows: retirement, restart: observation };
  });
}

const treasuryProbe = {
  native: "window.__geo",
  finance: "finance",
  cashKind: "treasury_cash",
  revenueKind: "treasury_revenue",
  transactionIdPrefix: "tx:",
  module: "budget",
  summary: "synth",
  currencyToggle: "#ccy-nav-btn",
  standardCurrency: '#ccy-menu:not(.hidden) [data-sel="std"]',
  displayCurrency: "#ccy-cur-code",
  standardCode: "DTS",
  standardSymbol: "◈",
  display: '.bud-snapshot-values [data-v="treasury"]',
  core: "core",
  deflate: "deflate",
  zstd: "zstd",
  rulesPrefix: "mod:",
} as const;

async function measureTreasury(
  socket: WebSocket,
  signal: AbortSignal,
  owner: compiledOwner,
  launch: string,
) {
  const { native, finance, cashKind, module, summary, display, core } = treasuryProbe;
  const panel = `.${qualificationFixture.panelClass}`;
  const { reply } = qualificationFixture;
  const encode = JSON.stringify;
  const evaluate = (expression: string) =>
    sendCdp(
      socket,
      probe.cdp.evaluate,
      { expression, returnByValue: true, awaitPromise: true },
      signal,
      120_000,
    );
  const readNative = async () => {
    const raw = (await evaluate(`(async () => {
      const sim = ${native}.getSim();
      const { artifact, meta } = await sim.saveSnapshot();
      const part = artifact.parts.find(({ id }) => id === ${encode(core)});
      const finance = artifact.parts.find(({ id }) => id === ${encode(finance)});
      async function decode(format) {
        return new Response(new Blob([finance.bytes]).stream().pipeThrough(new DecompressionStream(format))).json();
      }
      const ledger = await decode("deflate-raw").catch(() => decode("deflate"));
      const account = ledger.accounts.rows.find(row => row[3] === meta.playerKey && row[5] === ${encode(cashKind)});
      if (!account) throw new Error("The native finance ledger has no treasury cash account for the player seat.");
      const { rows, strings } = ledger.histories.transactions;
      const posting = rows.findLast(row => strings[row[3]] === ${encode(treasuryCommand.credit)});
      const chunks = [];
      const coreBytes = new Uint8Array(part.bytes);
      for (let offset = 0; offset < coreBytes.length; offset += 32768)
        chunks.push(String.fromCharCode(...coreBytes.subarray(offset, offset + 32768)));
      return { compression: part.compression, data: btoa(chunks.join("")),
        cashBn: account[7], account: account[0], currency: account[4], country: meta.nation?.a2,
        seat: meta.playerKey, campaign: meta.campaignId, day: meta.inGameDay, date: meta.inGameDate, paused: sim.speedIdx === 0,
        sequence: ledger.sequence, posting: posting && {
          id: posting[0] ?? (${encode(treasuryProbe.transactionIdPrefix)} + posting[1]), sequence: posting[1], day: posting[2], refs: posting[5],
          entries: Array.from({length: posting[4].length / 3}, (_, index) => ({
            account: strings[posting[4][index * 3]],
            kind: ledger.accounts.rows.find(row => row[0] === strings[posting[4][index * 3]])?.[5],
            debit: posting[4][index * 3 + 1], credit: posting[4][index * 3 + 2],
          })),
        },
      };
    })()`)) as {
      compression: string;
      data: string;
      cashBn: number;
      account: string;
      currency: string;
      country: string;
      seat: string;
      campaign: string;
      day: number;
      date: string;
      paused: boolean;
      sequence: number;
      posting?: {
        id: string;
        sequence: number;
        day: number;
        refs: { modId: string; countryKey: string; requestId: string; purposeId: string };
        entries: { account: string; kind: string; debit: number; credit: number }[];
      };
    };
    const compressed = Buffer.from(raw.data, "base64");
    const maxOutputLength = 64 * 1024 * 1024;
    const bytes =
      raw.compression === treasuryProbe.zstd
        ? zstdDecompressSync(compressed, { maxOutputLength })
        : raw.compression === treasuryProbe.deflate
          ? (() => {
              try {
                return inflateSync(compressed, { maxOutputLength });
              } catch {
                return inflateRawSync(compressed, { maxOutputLength });
              }
            })()
          : undefined;
    if (!bytes) throw new Error("The native save core compression was not recognized.");
    const manifest = JSON.parse(bytes.toString("utf8"));
    const integrity = manifest.sim?.campaignIntegrity;
    if (
      !Array.isArray(integrity?.usedCheatIds) ||
      !raw.campaign ||
      !raw.seat ||
      raw.country?.toUpperCase() !== "CA" ||
      !Number.isFinite(raw.cashBn) ||
      !raw.paused
    )
      throw new Error("The stock snapshot did not identify paused Canada cash and integrity.");
    return {
      campaign: raw.campaign,
      seat: raw.seat,
      account: raw.account,
      currency: raw.currency,
      sequence: raw.sequence,
      posting: raw.posting,
      day: raw.day,
      date: raw.date,
      paused: raw.paused,
      cashBn: raw.cashBn,
      integrity: integrity.usedCheatIds as string[],
      firstCheatId: integrity.firstCheatId as string | null,
      firstCheatDay: integrity.firstCheatDay as number | null,
    };
  };
  const fixture = (body: string) => `(() => {
    const outlet = document.querySelector(${encode(`[${rendererOutlet.attribute}="${rendererOutlet.value}"]`)});
    const panel = [...(outlet?.querySelectorAll("*") ?? [])].map(node => node.shadowRoot?.querySelector(${encode(panel)})).find(Boolean);
    if (!panel) return false;
    const reply = panel.querySelector(${encode(reply)});
    ${body}
  })()`;
  const action = async (label: string, previous: string) => {
    await waitForRenderer(
      socket,
      fixture(`
      const button = [...panel.querySelectorAll("button")].find(node => node.textContent.trim() === ${encode(label)});
      if (!button || reply.textContent !== ${encode(previous)}) return false;
      button.click();
      return true;
    `),
      label,
      signal,
    );
    await waitForRenderer(
      socket,
      fixture(`return reply.textContent !== ${encode(previous)};`),
      `${label} reply`,
      signal,
    );
    const value = await evaluate(fixture("return reply.textContent;"));
    if (typeof value !== "string" || !value.trim() || !Number.isFinite(Number(value)))
      throw new Error(`${label} returned ${String(value)}.`);
    return value;
  };
  const stockDisplay = async (previous?: string) => {
    await evaluate(`(() => {
      const manager = document.querySelector(${encode(probe.manager.root)});
      manager?.querySelector(${encode(probe.manager.close)})?.click();
      const currency = document.querySelector(${encode(treasuryProbe.displayCurrency)});
      if (currency?.textContent !== ${encode(treasuryProbe.standardCode)}) {
        document.querySelector(${encode(treasuryProbe.currencyToggle)})?.click();
        document.querySelector(${encode(treasuryProbe.standardCurrency)})?.click();
      }
      return currency?.textContent === ${encode(treasuryProbe.standardCode)};
    })()`).then((standard) => {
      if (standard !== true)
        throw new Error("The stock currency switcher did not select the standard engine unit.");
    });
    await evaluate(`(() => {
      ${native}.ui.openModule(${encode(module)}, ${encode(summary)});
      return true;
    })()`);
    const expression = `(() => {
      const node = document.querySelector(${encode(display)});
      return (node?.getClientRects().length && node.textContent?.trim()) || false;
    })()`;
    for (let attempt = 0; attempt < 30; attempt++) {
      const text = await evaluate(expression);
      if (typeof text === "string" && text !== previous && text !== "—") return text;
      await delay(1000, undefined, { signal });
    }
    throw new Error("The stock Budget Summary treasury field had no reading.");
  };
  const mount = async () => {
    await openCampaignManager(socket, signal);
    await selectManagerOwner(socket, owner, signal);
  };

  evidence.stoppedAt = "sampling fresh paused Canada and its native save integrity";
  await waitForRenderer(
    socket,
    `Boolean(${native}?.getSim() && document.querySelector(${encode(probe.controls.campaignMenu)}))`,
    "stock campaign session readiness",
    signal,
    120,
  );
  await evaluate(`${native}.getSim().setSpeed(0).then(() => true)`);
  const first = await readNative();
  const rulesId = treasuryProbe.rulesPrefix + owner.id;
  if (first.day !== 0 || first.integrity.includes(rulesId))
    throw new Error("The treasury campaign was not fresh and pre-tick.");
  await mount();
  evidence.stoppedAt = "checking CSS isolation and reading native treasury once";
  await waitForRenderer(socket, fixture("return Boolean(reply);"), panel, signal);
  const css = await evaluate(
    fixture(`
    const outside = document.createElement("section");
    document.body.append(outside);
    try {
      const before = getComputedStyle(outside).color;
      outside.className = panel.className;
      return { before, outside: getComputedStyle(outside).color, inside: getComputedStyle(panel).color };
    } finally {
      outside.remove();
    }
  `),
  );
  if (
    !css ||
    typeof css !== "object" ||
    !("inside" in css) ||
    !("outside" in css) ||
    !("before" in css) ||
    css.inside !== "rgb(11, 44, 77)" ||
    css.before !== css.outside ||
    css.inside === css.outside
  )
    throw new Error("Computed CSS did not distinguish the scoped page from its outside control.");
  const read = await action(qualificationFixture.read, "—");
  verifyTreasuryRead(first, await readNative(), Number(read));
  evidence.stoppedAt = "advancing exactly one day and checking the native rules marker";
  await evaluate(`${native}.getSim().advanceDays(1).then(() => true)`);
  const marked = await readNative();
  if (
    marked.day !== first.day + 1 ||
    marked.firstCheatId !== rulesId ||
    marked.firstCheatDay !== marked.day ||
    !marked.integrity.includes(rulesId)
  )
    throw new Error("The native first-day rules marker was not observed.");
  evidence.stoppedAt = "measuring the stock pre-credit finance display";
  const beforeText = await stockDisplay();
  console.info(`Stock pre-credit treasury: ${beforeText}`);
  // An ambiguous display must stop the trial before submitting a credit.
  const reading = (text: string) => {
    const symbol = treasuryProbe.standardSymbol;
    const number = text.startsWith(symbol)
      ? text.slice(symbol.length).trim()
      : text.endsWith(symbol)
        ? text.slice(0, -symbol.length).trim()
        : "";
    const match = /^(-?[\d,]+(?:\.\d{1,2})?)\s*bn$/i.exec(number);
    if (!match?.[1]) throw new Error("The stock treasury display did not identify DTS billions.");
    return Number(match[1].replaceAll(",", ""));
  };
  const displayBeforeBn = reading(beforeText);
  if (Math.abs(displayBeforeBn - marked.cashBn) > 0.00501)
    throw new Error("The stock display and native cash did not agree at display precision.");

  evidence.stoppedAt = "issuing one treasury credit and checking the two deltas";
  // Returning to the same owner may remount its page and reset the reply.
  await mount();
  await waitForRenderer(socket, fixture("return Boolean(reply);"), panel, signal);
  const previous = await evaluate(fixture("return reply.textContent;"));
  if (typeof previous !== "string") throw new Error("The treasury fixture reply was unavailable.");
  const credited = await action(qualificationFixture.credit, previous);
  const after = await readNative();
  const afterText = await stockDisplay(beforeText);
  verifyTreasuryCredit({
    first,
    marked,
    after,
    rulesId,
    displayBeforeBn,
    displayAfterBn: reading(afterText),
    replyBn: Number(credited),
  });
  evidence.stoppedAt = "verifying the native balanced posting witness";
  const posting = after.posting;
  if (
    !posting?.id ||
    posting.sequence !== marked.sequence + 1 ||
    posting.sequence !== after.sequence ||
    posting.day !== after.day ||
    posting.refs.modId !== owner.id ||
    posting.refs.countryKey !== after.seat ||
    !posting.refs.requestId ||
    !posting.refs.purposeId ||
    posting.entries.length !== 2 ||
    !posting.entries.some(
      (entry) => entry.account === after.account && entry.debit === 1 && entry.credit === 0,
    ) ||
    !posting.entries.some(
      (entry) =>
        entry.account !== after.account &&
        entry.kind === treasuryProbe.revenueKind &&
        entry.debit === 0 &&
        entry.credit === 1,
    )
  )
    throw new Error(
      `The native credit posting disagreed with the expected witness (sequence ${marked.sequence} → ${after.sequence}, posting sequence ${posting?.sequence}, day ${posting?.day}, owner ${posting?.refs.modId}, entry amounts ${JSON.stringify(posting?.entries.map(({ kind, debit, credit }) => ({ kind, debit, credit })))}).`,
    );
  return {
    kind: qualificationObservation.live,
    launch,
    first,
    marked,
    after,
    beforeText,
    afterText,
    displayCurrency: treasuryProbe.standardCode,
    displayScale: "billions",
    maximumDisplayDecimals: 2,
    read: Number(read),
    credited: Number(credited),
    css,
  };
}

async function observeTreasury(
  specimen: specimen,
  workspace: string,
  owner: compiledOwner,
  helper: string,
) {
  const profile = join(specimen.scratch, qualificationFixtures.treasuryProfile);
  await mkdir(profile);
  const owned = { ...specimen, profile };
  await stageOwners(owned, workspace, [owner]);
  await grantNativeTrust(owned, [owner]);
  await withConsentLaunch(
    owned,
    helper,
    owner,
    `Click ${frameworkConsent.confirm} in the native Geo ModForge approval dialog for ${owner.name}.`,
    async (socket, campaign, observation, _directory, confirm) => {
      await campaign();
      verifyOwnerAdmission(observation, [{ owner, admitted: false }]);
      await openCampaignManager(socket, owned.signal);
      await selectManagerOwner(socket, owner, owned.signal);
      const before = await consentKeys(profile);
      const key = JSON.stringify([
        profile,
        join(profile, probe.manager.modsFolder, owner.owner),
        owner.id,
        owner.version,
      ]);
      await confirm(
        () => frameworkButton(socket, frameworkConsent.approve, owned.signal, true),
        (signal) =>
          verifyConsentChoice(
            socket,
            { ...owned, signal },
            frameworkConsent.confirm,
            key,
            before,
            true,
          ),
      );
    },
  );
  await observeLaunch(owned, true, undefined, async (socket, _pid, campaign, observation) => {
    await campaign();
    verifyOwnerAdmission(observation, [{ owner, admitted: true }]);
    const launch = observation.entries[0]?.launchId;
    if (!launch) throw new Error("The treasury launch had no handshake identifier.");
    evidence.treasury = await measureTreasury(socket, owned.signal, owner, launch);
  });
}

function verifiedTeardown(teardown: trialTeardown | undefined) {
  return (
    teardown?.restore === teardownStatus.verified &&
    teardown.integrity === teardownStatus.verified &&
    teardown.deletion === teardownStatus.verified
  );
}

async function observeStartupMatrix(specimen: specimen) {
  const prior = await readFile(evidencePath, "utf8")
    .then((bytes) => JSON.parse(bytes) as typeof evidence)
    .catch(() => undefined);
  if (
    verifiedTeardown(prior?.teardown) &&
    prior &&
    prior.baselineSha256 === evidence.baselineSha256 &&
    isDeepStrictEqual(prior.target, evidence.target) &&
    isDeepStrictEqual(prior.composition, evidence.composition)
  ) {
    for (const scenario of Object.values(startupCase)) {
      const observed = prior.startup[scenario];
      const operatorStep = prior.operatorSteps.find(
        (step) => step.startup === scenario && step.input === operator.input && step.verified,
      );
      if (!observed?.pidVerified || !observed.portVerified || !operatorStep) continue;
      verifyLaunchPair(observed.entries, scenario === startupCase.committed);
      evidence.startup[scenario] = observed;
      evidence.operatorSteps.push(operatorStep);
      console.info(`Reusing ${scenario} evidence from the identical composition and pin.`);
    }
  }

  for (const scenario of Object.values(startupCase)) {
    if (evidence.startup[scenario]) continue;
    const observation = launchObservation();
    evidence.startup[scenario] = observation;
    const profile = join(specimen.scratch, `profile-${scenario}`);
    await mkdir(profile);
    evidence.stoppedAt = `waiting for operator readiness for ${scenario}`;
    await waitForOperator(specimen.signal);
    evidence.stoppedAt = `preparing the disposable receipt for ${scenario}`;
    await withReceiptFault(specimen.bundle, scenario, (journalSha256) =>
      observeLaunch({ ...specimen, profile }, false, { scenario, journalSha256, observation }),
    );
  }
}

async function resumeObservedCases() {
  const prior = await readFile(evidencePath, "utf8")
    .then((bytes) => JSON.parse(bytes) as typeof evidence)
    .catch(() => undefined);
  if (
    !prior?.ordinary ||
    !prior.replacement ||
    !prior.foreignProfile ||
    !prior.withdrawn ||
    !prior.inertInspection ||
    prior.inertSnapshots.length !== 6 ||
    !prior.inertSnapshots.every(
      (snapshot) =>
        snapshot.readiness?.launchId === prior.inertInspection?.entries[0]?.launchId &&
        snapshot.readiness?.kind === qualificationSignal.rendererReadiness,
    ) ||
    prior.frameworkConsent.length !== 4 ||
    !verifiedTeardown(prior.teardown) ||
    prior.baselineSha256 !== evidence.baselineSha256 ||
    !isDeepStrictEqual(prior.target, evidence.target) ||
    !matchesMatrixCandidate(prior, evidence)
  )
    return false;
  Object.assign(evidence, {
    ordinary: prior.ordinary,
    replacement: prior.replacement,
    foreignProfile: prior.foreignProfile,
    withdrawn: prior.withdrawn,
    ac5Refresh: prior.ac5Refresh,
    inertInspection: prior.inertInspection,
    inertSnapshots: prior.inertSnapshots,
    frameworkConsent: prior.frameworkConsent,
    nativeTrust: prior.nativeTrust,
    operatorSteps: prior.operatorSteps,
  });
  console.info(
    "Reusing completed live cases on the identical composition, fixture inventories and baseline pin.",
  );
  return true;
}

let fixtureArtifacts: compositionArtifacts | undefined;
let priorMatrix: typeof evidence | undefined;
try {
  const revision = await run("git", ["rev-parse", "HEAD"], { cwd: repository });
  evidence.sourceRevision = revision.stdout.trim();
  evidence.lockSha256 = sha256(await readFile(join(repository, "pnpm-lock.yaml")));
  await withInstalledSpecimen(
    args,
    async (specimen) => {
      if (mode === probe.inert) {
        priorMatrix = JSON.parse(await readFile(evidencePath, "utf8")) as typeof evidence;
        const fixtures = evidence.fixtures;
        const composition = evidence.composition;
        if (
          !fixtures ||
          !composition ||
          !fixtureArtifacts ||
          priorMatrix.verdict !== "passed" ||
          !verifiedTeardown(priorMatrix.teardown) ||
          !isDeepStrictEqual(priorMatrix.composition?.linkage, evidence.composition?.linkage) ||
          !isDeepStrictEqual(priorMatrix.target, evidence.target) ||
          priorMatrix.baselineSha256 !== evidence.baselineSha256
        )
          throw new Error("The AC5-only refresh requires a passed matrix with identical linkage.");
        const owners = [fixtures.primary, fixtures.secondary];
        await stageOwners(specimen, fixtureArtifacts.workspace, owners);
        await grantNativeTrust(specimen, owners);
        await inspectAndApprove(specimen, owners, await compileConsentHelper(specimen), true);
        if (evidence.inertSnapshots.length !== 6)
          throw new Error("The AC5 refresh did not complete all six snapshots.");
        let positive: launchObservation | undefined;
        await observeLaunch(
          specimen,
          true,
          undefined,
          async (socket, _pid, campaign, observation, logs) => {
            await campaign();
            verifyOwnerAdmission(
              observation,
              owners.map((owner) => ({ owner, admitted: true })),
            );
            await openCampaignManager(socket, specimen.signal);
            const fixtureLog = join(logs, qualificationFixture.log);
            for (const owner of owners) {
              await selectManagerOwner(socket, owner, specimen.signal);
              await waitForFixtureRows(fixtureLog, specimen.signal, (rows) =>
                rows.some(
                  (row) => row.kind === qualificationFixture.mounted && row.owner === owner.id,
                ),
              );
            }
            positive = observation;
          },
        );
        if (!positive) throw new Error("Missing AC5 positive control.");
        verifyEvaluators(positive, owners);
        evidence.ac5Refresh = {
          composition,
          fixtures,
          positive,
          teardown: {
            restore: teardownStatus.pending,
            integrity: teardownStatus.pending,
            deletion: teardownStatus.pending,
          },
        };
        return;
      }
      if (mode === probe.matrix) {
        await observeStartupMatrix(specimen);
        const fixtures = evidence.fixtures;
        if (!fixtures || !fixtureArtifacts)
          throw new Error("Missing compiled qualification fixtures.");
        const consentHelper = await compileConsentHelper(specimen);
        if (!(await resumeObservedCases())) {
          const owners = [fixtures.primary, fixtures.secondary];
          const profile = join(specimen.scratch, qualificationFixtures.firstProfile);
          await mkdir(profile);
          await stageOwners({ ...specimen, profile }, fixtureArtifacts.workspace, owners);
          await grantNativeTrust({ ...specimen, profile }, owners);
          await inspectAndApprove({ ...specimen, profile }, owners, consentHelper);
          await observeOrdinary({ ...specimen, profile }, fixtures.primary, fixtures.secondary);
          await observeReplacement(
            { ...specimen, profile },
            consentHelper,
            fixtures.primary,
            fixtureArtifacts.workspace,
            fixtures.replacement,
          );
          await observeForeignProfile(specimen, fixtureArtifacts.workspace, owners);
          await observeWithdrawal(
            { ...specimen, profile },
            consentHelper,
            fixtures.primary,
            fixtures.secondary,
          );
        }
        await observeTreasury(
          specimen,
          fixtureArtifacts.workspace,
          fixtures.primary,
          consentHelper,
        );
        return;
      }
      await observeLaunch(specimen, true);
      const profile = join(specimen.scratch, "profile-closed");
      await mkdir(profile);
      evidence.stoppedAt = "waiting for operator readiness";
      await waitForOperator(specimen.signal);
      await observeLaunch({ ...specimen, profile }, false);
    },
    async (artifacts) => {
      evidence.composition = await fingerprintComposition(artifacts);
      if (mode !== probe.mode) {
        evidence.fixtures = await compileFixtures(artifacts);
        fixtureArtifacts = artifacts;
      }
    },
    (teardown) => {
      evidence.teardown = teardown;
      evidence.cleanup = verifiedTeardown(teardown)
        ? teardownStatus.verified
        : teardownStatus.failed;
    },
  );
  evidence.verdict = "passed";
  evidence.stoppedAt = "none";
} catch (error) {
  if (error instanceof Error) console.error(error.message.split("\n")[0]);
  process.exitCode = 1;
  console.error(`Qualification probe stopped at ${evidence.stoppedAt}.`);
} finally {
  if (mode !== probe.inert) await writeFile(evidencePath, `${JSON.stringify(evidence, null, 2)}\n`);
  else if (
    priorMatrix &&
    evidence.ac5Refresh &&
    evidence.teardown &&
    evidence.verdict === "passed" &&
    verifiedTeardown(evidence.teardown)
  ) {
    priorMatrix.ac5Refresh = { ...evidence.ac5Refresh, teardown: evidence.teardown };
    priorMatrix.inertInspection = evidence.inertInspection;
    priorMatrix.inertSnapshots = evidence.inertSnapshots;
    await writeFile(evidencePath, `${JSON.stringify(priorMatrix, null, 2)}\n`);
  }
}
