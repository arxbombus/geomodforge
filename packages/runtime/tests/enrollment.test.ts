import { expect, test } from "vitest";
import { workerEnrollment } from "../src/worker/campaign/enrollment.js";
import { nativeStatus } from "../src/worker/campaign/native-status.js";

test("binds a private grant to the reconstructed record and current simulation", () => {
  const enrollment = workerEnrollment();
  const campaign = nativeStatus(enrollment.connection);
  const sim = {};
  const host = { sim, sessionId: 12, sessionEpoch: 3, fault: false };
  const record = { id: "eligible", version: "1.0.0", failed: null, phase: null };
  const connectionId = "640ddd78-68df-4f1b-bf91-324816808d74";
  const grant = {
    modId: record.id,
    modVersion: record.version,
    connectionId,
    capability: "treasury",
  };
  const script = {
    modId: record.id,
    version: record.version,
    data: { ordinary: "42", "@geomodforge/launch-grant": JSON.stringify(grant) },
  };
  expect(enrollment.enroll(sim, { ...record, id: "foreign" }, script)).toEqual({ ordinary: "42" });
  expect(enrollment.connection(sim)).toBeUndefined();
  expect(enrollment.enroll(sim, record, script)).toEqual({ ordinary: "42" });
  expect(enrollment.grant(sim, record)).toEqual(grant);
  expect(enrollment.grant({}, record)).toBeUndefined();
  expect(enrollment.grant(sim, { ...record })).toBeUndefined();
  expect(campaign.live(sim)).toBeUndefined();
  campaign.observe(host);
  expect(campaign.status(sim, 12, 3)).toEqual({ connectionId, sessionId: 12, sessionEpoch: 3 });
  host.fault = true;
  expect(campaign.status(sim, 12, 3)).toEqual({ sessionId: null, sessionEpoch: 3 });
  expect(campaign.live(sim)).toBeUndefined();
});
