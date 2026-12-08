import { realmId, type workerApi, type workerPreflightApi } from "@geomodforge/contracts";
import { labelFor } from "../shared/build-label.js";
import { workerEnrollment } from "./campaign/enrollment.js";
import { nativeStatus } from "./campaign/native-status.js";
import { treasuryCommands } from "./treasury/command.js";

export const label = labelFor(realmId.worker);

const enrollment = workerEnrollment();
const campaign = nativeStatus(enrollment.connection);
export const { status } = campaign;
export const { enroll } = enrollment;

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
