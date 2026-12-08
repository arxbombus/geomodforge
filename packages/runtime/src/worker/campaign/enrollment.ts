import {
  decodeLaunchGrant,
  type launchGrant,
  launchGrantKey,
  stripLaunchGrant,
} from "../../shared/launch-grant.js";

import type { nativeWorkerRecord } from "../../shared/native-worker-record.js";

type script = { modId: string; version: string; data: Record<string, string> };
type enrolled = { simulation: object; grant: launchGrant };

export function workerEnrollment() {
  const records = new WeakMap<nativeWorkerRecord, enrolled>();
  const connections = new WeakMap<object, string>();

  return {
    enroll(simulation: object, record: nativeWorkerRecord, script: script) {
      const { data } = script;
      if (!data || !Object.hasOwn(data, launchGrantKey)) return data;
      const grant = decodeLaunchGrant(data[launchGrantKey], record.id, record.version);
      const connection = connections.get(simulation);
      if (
        grant &&
        record.id === script.modId &&
        record.version === script.version &&
        (connection === undefined || connection === grant.connectionId)
      ) {
        records.set(record, { simulation, grant });
        connections.set(simulation, grant.connectionId);
      }
      return stripLaunchGrant(data);
    },
    grant(simulation: object, record: nativeWorkerRecord) {
      const enrolled = records.get(record);
      if (enrolled?.simulation === simulation) return enrolled.grant;
    },
    connection(simulation: object) {
      return connections.get(simulation);
    },
    clear(simulation: object) {
      connections.delete(simulation);
    },
  };
}
