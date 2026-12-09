import {
  canonicalJson,
  createBindingKey,
  qualificationSignal,
  readRecord,
  realmId,
} from "@geomodforge/contracts";

type matrixCandidate = { composition: unknown; fixtures: unknown };

export function matchesMatrixCandidate(
  prior: matrixCandidate & { ac5Refresh?: matrixCandidate | undefined },
  candidate: matrixCandidate,
) {
  return (
    canonicalJson(prior.composition) === canonicalJson(candidate.composition) &&
    canonicalJson(prior.fixtures) === canonicalJson(candidate.fixtures) &&
    (!prior.ac5Refresh ||
      (canonicalJson(prior.ac5Refresh.composition) === canonicalJson(candidate.composition) &&
        canonicalJson(prior.ac5Refresh.fixtures) === canonicalJson(candidate.fixtures)))
  );
}

const steamConnection = {
  state: /\[(Logged On|Logged Off|Logging On|Connecting|Disconnected)(?:,|\])/,
  on: "Logged On",
  loggingOn: "Logging On",
  response: "RecvMsgClientLogOnResponse()",
  ok: "'OK'",
  complete: "processing complete",
} as const;

export function hasSteamLogon(log: string) {
  const states = log.split("\n").flatMap((line) => {
    const state = steamConnection.state.exec(line)?.[1];
    return state ? [{ state, line }] : [];
  });
  if (states.at(-1)?.state !== steamConnection.on) return false;

  const firstOn = states.findLastIndex(({ state }) => state !== steamConnection.on) + 1;
  const previous = states[firstOn - 1];
  const successful = (line: string) =>
    line.includes(steamConnection.response) && line.includes(steamConnection.ok);
  return states
    .slice(firstOn)
    .some(
      ({ line }) =>
        successful(line) ||
        (line.includes(steamConnection.response) &&
          line.includes(steamConnection.complete) &&
          previous?.state === steamConnection.loggingOn &&
          successful(previous.line)),
    );
}

type observedLabel = {
  realm?: string;
  key?: unknown;
};

export type launchEntry = {
  endpoint?: observedLabel;
  preload?: observedLabel;
  main?: observedLabel;
  launchId?: string;
  journalSha256?: string | null;
  attached?: boolean;
};

export function verifyLaunchPair(entries: readonly launchEntry[], attached: boolean) {
  const [renderer, worker] = entries;
  if (
    entries.length !== 2 ||
    renderer?.endpoint?.realm !== realmId.renderer ||
    renderer.preload?.realm !== realmId.preload ||
    worker?.endpoint?.realm !== realmId.worker ||
    renderer.attached !== attached ||
    worker.attached !== attached ||
    !renderer.launchId ||
    renderer.launchId !== worker.launchId ||
    renderer.journalSha256 !== worker.journalSha256 ||
    (attached
      ? typeof renderer.journalSha256 !== "string" || !/^[a-f0-9]{64}$/.test(renderer.journalSha256)
      : renderer.journalSha256 !== null) ||
    [renderer.main, worker.main].some((label) => label?.realm !== realmId.main)
  )
    throw new Error("The ordered renderer and first campaign worker launch records did not match.");
  const key = canonicalJson(createBindingKey());
  if (
    [renderer.endpoint, renderer.preload, renderer.main, worker.endpoint, worker.main].some(
      (label) => canonicalJson(label?.key) !== key,
    )
  )
    throw new Error("The launch records did not agree on the bound build.");
}

export type observerWindow = {
  launch: string;
  readyAt: number;
  startAt: number;
  endAt: number;
};

export function verifyObserverWindow(window: observerWindow, launch: string) {
  const { readyAt, startAt, endAt } = window;
  if (
    !launch ||
    window.launch !== launch ||
    ![readyAt, startAt, endAt].every(Number.isFinite) ||
    readyAt > startAt ||
    startAt >= endAt
  )
    throw new Error("Expected a completed observation window with a ready observer.");
}

type roleFingerprint = { path: string; sizeBytes: number; sha256: string };

export function verifyRoleFingerprints(
  expected: readonly roleFingerprint[],
  served: readonly roleFingerprint[],
) {
  const byPath = new Map(served.map((role) => [role.path, role]));
  if (
    expected.length === 0 ||
    expected.length !== served.length ||
    byPath.size !== served.length ||
    new Set(expected.map(({ path }) => path)).size !== expected.length ||
    expected.some(({ path, sizeBytes, sha256 }) => {
      const actual = byPath.get(path);
      return actual?.sizeBytes !== sizeBytes || actual.sha256 !== sha256;
    })
  )
    throw new Error("The served roles did not match the independent file inventory.");
}

export function verifyRetirement({
  previous,
  replacement,
  before,
  after,
  retired,
}: {
  previous: string;
  replacement: string;
  before: readonly string[];
  after: readonly string[];
  retired: readonly string[];
}) {
  if (
    !previous ||
    !replacement ||
    previous === replacement ||
    before.length !== 1 ||
    before[0] !== previous ||
    retired.length !== 1 ||
    retired[0] !== previous ||
    after.length !== 1 ||
    after[0] !== replacement
  )
    throw new Error("The shared stimulus did not isolate the replacement mount.");
}

type treasuryReading = {
  campaign: string;
  seat: string;
  account: string;
  day: number;
  paused: boolean;
  cashBn: number;
  integrity: readonly string[];
};

export function verifyTreasuryRead(
  before: treasuryReading,
  after: treasuryReading,
  balanceBn: number,
) {
  if (
    !before.paused ||
    !Number.isFinite(balanceBn) ||
    before.cashBn !== balanceBn ||
    canonicalJson(before) !== canonicalJson(after)
  )
    throw new Error("The read reply did not preserve the native cash and integrity state.");
}

export function verifyTreasuryCredit({
  first,
  marked,
  after,
  rulesId,
  displayBeforeBn,
  displayAfterBn,
  replyBn,
}: {
  first: treasuryReading;
  marked: treasuryReading;
  after: treasuryReading;
  rulesId: string;
  displayBeforeBn: number;
  displayAfterBn: number;
  replyBn: number;
}) {
  if (
    !rulesId ||
    first.integrity.includes(rulesId) ||
    !marked.integrity.includes(rulesId) ||
    !after.integrity.includes(rulesId) ||
    marked.day !== first.day + 1 ||
    after.day !== marked.day ||
    ![first, marked, after].every(
      ({ campaign, seat, account, paused }) =>
        paused && campaign === first.campaign && seat === first.seat && account === first.account,
    )
  )
    throw new Error(
      "The paused campaign did not acquire the owner integrity marker before credit.",
    );
  if (
    after.cashBn - marked.cashBn !== 1 ||
    displayAfterBn - displayBeforeBn !== 1 ||
    replyBn !== after.cashBn
  )
    throw new Error(
      "The balance reply and both independent readings must confirm a one-billion credit.",
    );
}

export async function requireRendererLog(read: () => Promise<string>, launchId: string) {
  const log = await read().catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
    throw new Error("The renderer evaluator log is missing.", { cause: error });
  });
  const ready = log.split("\n").some((line) => {
    const prefix = `${qualificationSignal.tag} `;
    if (!line.startsWith(prefix)) return false;
    const row = readRecord(JSON.parse(line.slice(prefix.length)));
    return (
      row?.kind === qualificationSignal.rendererReadiness &&
      row.launchId === launchId &&
      row.realm === realmId.renderer
    );
  });
  if (!ready) throw new Error("The renderer evaluator log lacks launch-matched readiness.");
  return log;
}
