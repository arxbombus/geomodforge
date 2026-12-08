import type { treasuryAvailability, treasuryOutcome } from "./vocabulary.js";

export type capability<T> =
  | { kind: typeof treasuryAvailability.available; value: T }
  | {
      kind: typeof treasuryOutcome.unavailable;
      reason:
        | typeof treasuryAvailability.notDeclared
        | typeof treasuryAvailability.unavailableOnBuild
        | typeof treasuryAvailability.noActiveCampaign
        | typeof treasuryOutcome.sessionEnded;
    };

type outcome<T, R> =
  | { kind: typeof treasuryOutcome.ok; value: T }
  | { kind: typeof treasuryOutcome.issue; reason: R };

export type treasury = {
  read(): Promise<
    outcome<
      { balanceBn: number },
      | typeof treasuryOutcome.unavailable
      | typeof treasuryOutcome.sessionEnded
      | typeof treasuryOutcome.readFailed
    >
  >;
  creditBn(
    amountBn: number,
  ): Promise<
    outcome<
      { beforeBn: number; afterBn: number },
      | typeof treasuryOutcome.unavailable
      | typeof treasuryOutcome.sessionEnded
      | typeof treasuryOutcome.invalidAmount
      | typeof treasuryOutcome.creditRejected
      | typeof treasuryOutcome.outcomeUnknown
    >
  >;
};
