import { type sessionStatus, sessionStatusField } from "../../shared/session-status.js";

export const nativeStatusField = {
  sim: "sim",
  fault: "fault",
} as const;

type nativeHost = {
  [nativeStatusField.sim]: object;
  [sessionStatusField.sessionId]: number;
  [sessionStatusField.sessionEpoch]: number;
  [nativeStatusField.fault]?: unknown;
};

export function nativeStatus(connection: (simulation: object) => string | undefined) {
  let observed: { host: nativeHost; simulation: object } | undefined;
  return {
    observe(host: nativeHost) {
      observed = { host, simulation: host[nativeStatusField.sim] };
    },
    status(simulation: object, sessionId: number, sessionEpoch: number): sessionStatus {
      if (
        observed?.simulation === simulation &&
        observed.host[nativeStatusField.sim] === simulation &&
        !observed.host[nativeStatusField.fault]
      ) {
        const connectionId = connection(simulation);
        return connectionId
          ? {
              [sessionStatusField.sessionId]: sessionId,
              [sessionStatusField.sessionEpoch]: sessionEpoch,
              [sessionStatusField.connectionId]: connectionId,
            }
          : {
              [sessionStatusField.sessionId]: sessionId,
              [sessionStatusField.sessionEpoch]: sessionEpoch,
            };
      }
      return {
        [sessionStatusField.sessionId]: null,
        [sessionStatusField.sessionEpoch]: sessionEpoch,
      };
    },
    live(simulation: object) {
      if (
        observed?.simulation !== simulation ||
        observed.host[nativeStatusField.sim] !== simulation ||
        observed.host[nativeStatusField.fault]
      )
        return;
      const {
        [sessionStatusField.sessionId]: sessionId,
        [sessionStatusField.sessionEpoch]: sessionEpoch,
      } = observed.host;
      const connectionId = connection(simulation);
      if (connectionId && sessionId != null)
        return { connectionId, sessionId: String(sessionId), sessionEpoch };
    },
  };
}
