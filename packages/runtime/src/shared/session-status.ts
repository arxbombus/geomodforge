export const sessionStatusField = {
  sessionId: "sessionId",
  sessionEpoch: "sessionEpoch",
  connectionId: "connectionId",
} as const;

export type sessionStatus = {
  [sessionStatusField.sessionId]: number | null;
  [sessionStatusField.sessionEpoch]: number;
  [sessionStatusField.connectionId]?: string;
};
