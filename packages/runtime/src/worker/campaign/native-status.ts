export function nativeStatus() {
  let observed: unknown;
  return {
    observe(simulation: unknown) {
      observed = simulation;
    },
    status(simulation: unknown, sessionId: number, sessionEpoch: number) {
      if (observed === simulation && simulation) return { sessionId, sessionEpoch };
      observed = undefined;
      return { sessionId: null, sessionEpoch };
    },
  };
}
