type nativeHost = { sim: object; sessionId: number; sessionEpoch: number; fault?: unknown };

export function nativeStatus(connection: (simulation: object) => string | undefined) {
  let observed: { host: nativeHost; simulation: object } | undefined;
  return {
    observe(host: nativeHost) {
      observed = { host, simulation: host.sim };
    },
    status(simulation: object, sessionId: number, sessionEpoch: number) {
      if (
        observed?.simulation === simulation &&
        observed.host.sim === simulation &&
        !observed.host.fault
      ) {
        const connectionId = connection(simulation);
        return connectionId
          ? { sessionId, sessionEpoch, connectionId }
          : { sessionId, sessionEpoch };
      }
      return { sessionId: null, sessionEpoch };
    },
    live(simulation: object) {
      if (
        observed?.simulation !== simulation ||
        observed.host.sim !== simulation ||
        observed.host.fault
      )
        return;
      const { sessionId, sessionEpoch } = observed.host;
      const connectionId = connection(simulation);
      if (connectionId && sessionId != null)
        return { connectionId, sessionId: String(sessionId), sessionEpoch };
    },
  };
}
