import type { creditOutcome, readOutcome, treasuryRequest } from "@geomodforge/contracts";
import {
  treasuryAvailability,
  treasuryCommand,
  treasuryOperation,
  treasuryOutcome,
} from "@geomodforge/contracts";
import type { authorContext } from "@geomodforge/sdk";
import { once } from "../../shared/dispose.js";
import { treasuryAccess } from "../../shared/generation-wire.js";
import { type sessionStatus, sessionStatusField } from "../../shared/session-status.js";
import { encodeTreasuryCommandArgs } from "../../shared/treasury-command-args.js";
import { campaignSession } from "./campaign.js";
import { treasuryReplyKind, treasuryResponse } from "./treasury-reply.js";

const nativeSessionField = {
  client: "client",
  worker: "worker",
  status: "status",
} as const;

const nativeEvent = { error: "error", status: "status" } as const;
const nativeCommand = "executeModScriptCommand";
const transportLoss = "transport-loss";

const nativeMethod = {
  subscribe: "subscribe",
  unsubscribe: "unsubscribe",
  queryView: "queryView",
  command: "command",
} as const;

type nativeSession = {
  client: {
    worker: { id: string };
    [sessionStatusField.sessionEpoch]: number;
    closed: boolean;
    [nativeSessionField.status]?: sessionStatus;
    on(event: typeof nativeEvent.status, listener: () => void): () => void;
  };
  on(event: typeof nativeEvent.error, listener: () => void): () => void;
  dispose(): Promise<void>;
  [nativeMethod.subscribe](view: string, args?: Record<string, unknown>): Promise<unknown>;
  [nativeMethod.unsubscribe](view: string): Promise<unknown>;
  [nativeMethod.queryView](view: string, args?: Record<string, unknown>): Promise<unknown>;
  [nativeMethod.command](name: string, args?: unknown[]): Promise<unknown>;
};
type nativeOperation =
  | [
      typeof nativeMethod.subscribe | typeof nativeMethod.queryView,
      string,
      Record<string, unknown>?,
    ]
  | [typeof nativeMethod.unsubscribe, string]
  | [typeof nativeMethod.command, string, unknown[]?];

export function nativeCampaign() {
  const lifetime = campaignSession();
  let active:
    | {
        session: nativeSession;
        workerConnection: string | undefined;
        connection: ReturnType<typeof lifetime.connect>;
        live: () => boolean;
        close: () => void;
      }
    | undefined;

  function disconnect() {
    active?.close();
  }

  return {
    own(...args: Parameters<typeof lifetime.own>) {
      if (active?.live()) return lifetime.own(...args);
    },
    retireOwner: lifetime.retireOwner,
    mount: lifetime.mount,
    closeMount: lifetime.closeMount,
    disconnect,
    promote<Result>(publish: () => Result, current: () => nativeSession): Result {
      disconnect();
      const result = publish();
      const session = current();
      const { [nativeSessionField.client]: client } = session;
      const transport = client[nativeSessionField.worker].id;
      const stamp = client[nativeSessionField.status];
      if (
        stamp?.[sessionStatusField.sessionId] == null ||
        client.closed ||
        stamp[sessionStatusField.sessionEpoch] !== client[sessionStatusField.sessionEpoch]
      )
        return result;
      const id = String(stamp[sessionStatusField.sessionId]);
      const epoch = stamp[sessionStatusField.sessionEpoch];
      const workerConnection = stamp[sessionStatusField.connectionId];
      const connection = lifetime.connect(transport);
      const live = () => {
        if (active?.connection !== connection) return false;
        const status = client[nativeSessionField.status];
        if (
          session[nativeSessionField.client] === client &&
          !client.closed &&
          client[nativeSessionField.worker].id === transport &&
          client[sessionStatusField.sessionEpoch] === epoch &&
          status?.[sessionStatusField.sessionId] === stamp[sessionStatusField.sessionId] &&
          status[sessionStatusField.sessionEpoch] === epoch &&
          status[sessionStatusField.connectionId] === workerConnection
        )
          return true;
        close();
        return false;
      };
      const close = once(() => {
        active = undefined;
        lifetime.disconnect(connection);
        unsubscribe();
        unstatus();
      });
      const unsubscribe = session.on(nativeEvent.error, close);
      const unstatus = client.on(nativeEvent.status, live);
      const dispose = session.dispose.bind(session);
      session.dispose = () => {
        close();
        return dispose();
      };
      active = { session, connection, live, close, workerConnection };
      lifetime.promote(connection, id, epoch, workerConnection);
      return result;
    },
    context(
      access: treasuryAccess,
      mount: () => ReturnType<typeof lifetime.mount> | undefined,
    ): authorContext {
      let owner: ReturnType<typeof lifetime.own>;
      return {
        treasury() {
          const token = mount();
          if (!token?.current)
            return { kind: treasuryOutcome.unavailable, reason: treasuryOutcome.sessionEnded };
          if (access !== treasuryAccess.granted)
            return { kind: treasuryOutcome.unavailable, reason: access };
          const binding = active;
          if (!binding?.live() || !binding.workerConnection)
            return {
              kind: treasuryOutcome.unavailable,
              reason: owner ? treasuryOutcome.sessionEnded : treasuryAvailability.noActiveCampaign,
            };
          owner ??= lifetime.own(token.mod, () => {});
          if (owner) token.owned = owner;
          const currentOwner = owner;
          if (!currentOwner || !lifetime.current(binding.connection, currentOwner, token))
            return { kind: treasuryOutcome.unavailable, reason: treasuryOutcome.sessionEnded };

          function submit(
            operation: typeof treasuryOperation.read,
            amountBn?: undefined,
          ): Promise<readOutcome>;
          function submit(
            operation: typeof treasuryOperation.credit,
            amountBn: number,
          ): Promise<creditOutcome>;
          function submit(
            operation: typeof treasuryOperation.read | typeof treasuryOperation.credit,
            amountBn?: number,
          ): Promise<readOutcome | creditOutcome> {
            if (!binding?.live() || !currentOwner || !token?.current)
              return Promise.resolve({
                kind: treasuryOutcome.issue,
                reason: treasuryOutcome.sessionEnded,
              });
            const requestId = crypto.randomUUID();
            const envelope = { owner: currentOwner.key, requestId };
            const request: treasuryRequest =
              operation === treasuryOperation.credit
                ? { ...envelope, operation, amountBn: amountBn as number }
                : { ...envelope, operation };
            const name = treasuryCommand[operation];
            const payload = {
              modId: request.owner.modId,
              name,
              args: encodeTreasuryCommandArgs(request),
            };
            return new Promise((resolve) => {
              let finish: (() => void) | undefined;
              function settle(outcome: readOutcome | creditOutcome) {
                if (!finish) return;
                finish();
                finish = undefined;
                resolve(outcome);
              }
              const retired = () =>
                settle({
                  kind: treasuryOutcome.issue,
                  reason:
                    operation === treasuryOperation.credit
                      ? treasuryOutcome.outcomeUnknown
                      : treasuryOutcome.sessionEnded,
                });
              finish = lifetime.track(binding.connection, currentOwner, token, retired);
              if (!finish) {
                resolve({ kind: treasuryOutcome.issue, reason: treasuryOutcome.sessionEnded });
                return;
              }
              const failure = (
                cause:
                  | typeof transportLoss
                  | typeof treasuryReplyKind.commandFailed
                  | typeof treasuryReplyKind.malformed,
              ) => {
                if (!binding.live()) retired();
                else if (cause === transportLoss && operation === treasuryOperation.read)
                  settle({ kind: treasuryOutcome.issue, reason: treasuryOutcome.readFailed });
                else
                  settle({
                    kind: treasuryOutcome.issue,
                    reason:
                      operation === treasuryOperation.credit
                        ? treasuryOutcome.outcomeUnknown
                        : treasuryOutcome.readFailed,
                  });
              };
              const receive = (value: unknown) => {
                if (!finish) return;
                if (!binding.live()) return retired();
                const result = treasuryResponse(value, request, name);
                if (result.kind === treasuryReplyKind.matched) settle(result.reply.outcome);
                else if (result.kind === treasuryReplyKind.unavailable)
                  settle({ kind: treasuryOutcome.issue, reason: treasuryOutcome.unavailable });
                else if (result.kind === treasuryReplyKind.refused)
                  settle({
                    kind: treasuryOutcome.issue,
                    reason:
                      operation === treasuryOperation.credit
                        ? treasuryOutcome.creditRejected
                        : treasuryOutcome.readFailed,
                  });
                else failure(result.kind);
              };
              try {
                void binding.session[nativeMethod.command](nativeCommand, [payload]).then(
                  receive,
                  () => failure(transportLoss),
                );
              } catch {
                failure(transportLoss);
              }
            });
          }

          return {
            kind: treasuryAvailability.available,
            value: {
              read: () => submit(treasuryOperation.read),
              creditBn: (amountBn) => submit(treasuryOperation.credit, amountBn),
            },
          };
        },
      };
    },
    request(
      owner: NonNullable<ReturnType<typeof lifetime.own>>,
      mount: ReturnType<typeof lifetime.mount>,
      generation: number,
      operation: nativeOperation,
    ) {
      const binding = active;
      if (!binding) return;
      const [name, target, args] = operation;
      const send = lifetime.prepare(
        binding.connection,
        owner,
        mount,
        generation,
        name,
        binding.live,
      );
      return () =>
        send(async (stamp) => {
          const session = binding.session;
          let value: unknown;
          switch (name) {
            case nativeMethod.subscribe:
            case nativeMethod.queryView:
              value = await session[name](target, args);
              break;
            case nativeMethod.unsubscribe:
              value = await session[nativeMethod.unsubscribe](target);
              break;
            case nativeMethod.command:
              value = await session[nativeMethod.command](target, args);
              break;
          }
          return { ...stamp, value };
        });
    },
  };
}
