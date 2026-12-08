import {
  decodeLaunchGrant,
  type launchGrant,
  launchGrantKey,
  stripLaunchGrant,
} from "../../shared/launch-grant.js";

import {
  nativeWorkerField,
  type nativeWorkerRecord,
  type nativeWorkerScript,
} from "../../shared/native-worker-record.js";

type enrolled = { simulation: object; grant: launchGrant };

export function workerEnrollment() {
  const records = new WeakMap<nativeWorkerRecord, enrolled>();
  const connections = new WeakMap<object, string>();

  return {
    enroll(simulation: object, record: nativeWorkerRecord, script: nativeWorkerScript) {
      const { [nativeWorkerField.data]: data } = script;
      if (!data || !Object.hasOwn(data, launchGrantKey)) return data;
      const grant = decodeLaunchGrant(
        data[launchGrantKey],
        record[nativeWorkerField.id],
        record[nativeWorkerField.version],
      );
      const connection = connections.get(simulation);
      if (
        grant &&
        record[nativeWorkerField.id] === script[nativeWorkerField.modId] &&
        record[nativeWorkerField.version] === script[nativeWorkerField.version] &&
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
