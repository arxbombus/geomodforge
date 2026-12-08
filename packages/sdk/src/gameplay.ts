export type capability<T> =
  | { kind: "available"; value: T }
  | {
      kind: "unavailable";
      reason: "not-declared" | "unavailable-on-build" | "no-active-campaign" | "session-ended";
    };

type outcome<T, R> = { kind: "ok"; value: T } | { kind: "issue"; reason: R };

export type treasury = {
  read(): Promise<outcome<{ balanceBn: number }, "unavailable" | "session-ended" | "read-failed">>;
  creditBn(
    amountBn: number,
  ): Promise<
    outcome<
      { beforeBn: number; afterBn: number },
      "unavailable" | "session-ended" | "invalid-amount" | "credit-rejected" | "outcome-unknown"
    >
  >;
};
