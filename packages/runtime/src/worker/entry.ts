import {
  qualificationFixture,
  type qualificationIdentity,
  qualificationSignal,
  readRecord,
  realmId,
  type workerApi,
  type workerPreflightApi,
} from "@geomodforge/contracts";
import { labelFor } from "../shared/build-label.js";
import { launchEntry, readInheritedDecision } from "../shared/launch-decision.js";
import { nativeWorkerField, type nativeWorkerRecord } from "../shared/native-worker-record.js";
import { workerEnrollment } from "./campaign/enrollment.js";
import { nativeStatus } from "./campaign/native-status.js";
import { treasuryCommands } from "./treasury/command.js";

export const label = labelFor(realmId.worker);

const enrollment = workerEnrollment();
const campaign = nativeStatus(enrollment.connection);
export const { status } = campaign;
let attach = true;
let observe:
  | ((
      kind: typeof qualificationSignal.evaluation | typeof qualificationSignal.registration,
      identity: qualificationIdentity,
      registrations: readonly string[],
    ) => void)
  | undefined;
let digest: ((source: Uint8Array) => string) | undefined;
const observedSources = new WeakMap<nativeWorkerRecord, qualificationIdentity>();

export function launch(encoded: string | undefined, fingerprint?: typeof digest) {
  const decision = readInheritedDecision(encoded);
  attach = launchEntry(decision, label, console.info);
  const launchId = readRecord(decision)?.launchId;
  digest = fingerprint;
  observe =
    fingerprint && typeof launchId === "string"
      ? (kind, identity, registrations) =>
          console.info(
            qualificationSignal.tag,
            JSON.stringify({
              kind,
              launchId,
              realm: realmId.worker,
              ...identity,
              registrations,
            }),
          )
      : undefined;
}

export function evaluate(record: nativeWorkerRecord, source: string, run: () => unknown) {
  const owner = record[nativeWorkerField.id];
  if (
    digest &&
    observe &&
    (owner === qualificationFixture.primary || owner === qualificationFixture.secondary)
  ) {
    const bytes = new TextEncoder().encode(source);
    const identity = { owner, bytes: bytes.length, sha256: digest(bytes) };
    observedSources.set(record, identity);
    observe(qualificationSignal.evaluation, identity, []);
  }
  return run();
}

export function register(record: nativeWorkerRecord, commands: Iterable<string>) {
  const identity = observedSources.get(record);
  if (identity) observe?.(qualificationSignal.registration, identity, [...commands]);
}
export const enroll: typeof enrollment.enroll = (simulation, record, script) =>
  attach ? enrollment.enroll(simulation, record, script) : script.data;

export function boot(host: Parameters<typeof campaign.observe>[0], initialize: () => unknown) {
  enrollment.clear(host.sim);
  try {
    const result = initialize();
    campaign.observe(host);
    return result;
  } catch (error) {
    enrollment.clear(host.sim);
    throw error;
  }
}

const treasury = treasuryCommands(enrollment.grant, campaign.live);
export const { facet: treasuryApi, preflight, invoke } = treasury;

export type workerApiContract = Pick<typeof import("./entry.js"), workerApi>;
export type workerPreflightContract = Pick<
  NonNullable<ReturnType<workerApiContract[typeof workerApi.preflight]>>,
  workerPreflightApi
>;
