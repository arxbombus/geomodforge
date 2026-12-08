import type { creditOutcome, readOutcome, treasuryRequest } from "@geomodforge/contracts";
import type { authorContext } from "@geomodforge/sdk";
import { once } from "../../shared/dispose.js";
import type { treasuryAccess } from "../../shared/generation-wire.js";
import { encodeTreasuryCommandArgs } from "../../shared/treasury-command-args.js";
import { treasuryName } from "../../shared/treasury-names.js";
import { campaignSession } from "./campaign.js";
import { treasuryResponse } from "./treasury-reply.js";

type nativeSession = {
  client: {
    worker: { id: string };
    sessionEpoch: number;
    closed: boolean;
    status?: { sessionId: number | null; sessionEpoch: number; connectionId?: string };
    on(event: "status", listener: () => void): () => void;
  };
  on(event: "error", listener: () => void): () => void;
  dispose(): Promise<void>;
  subscribe(view: string, args?: Record<string, unknown>): Promise<unknown>;
  unsubscribe(view: string): Promise<unknown>;
  queryView(view: string, args?: Record<string, unknown>): Promise<unknown>;
  command(name: string, args?: unknown[]): Promise<unknown>;
};
type nativeOperation =
  | ["subscribe" | "queryView", string, Record<string, unknown>?]
  | ["unsubscribe", string]
  | ["command", string, unknown[]?];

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
      const { client } = session;
      const transport = client.worker.id;
      const stamp = client.status;
      if (stamp?.sessionId == null || client.closed || stamp.sessionEpoch !== client.sessionEpoch)
        return result;
      const id = String(stamp.sessionId);
      const epoch = stamp.sessionEpoch;
      const workerConnection = stamp.connectionId;
      const connection = lifetime.connect(transport);
      const live = () => {
        if (active?.connection !== connection) return false;
        if (
          session.client === client &&
          !client.closed &&
          client.worker.id === transport &&
          client.sessionEpoch === epoch &&
          client.status?.sessionId === stamp.sessionId &&
          client.status.sessionEpoch === epoch &&
          client.status.connectionId === workerConnection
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
      const unsubscribe = session.on("error", close);
      const unstatus = client.on("status", live);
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
          if (!token?.current) return { kind: "unavailable", reason: "session-ended" };
          if (access !== "granted") return { kind: "unavailable", reason: access };
          const binding = active;
          if (!binding?.live() || !binding.workerConnection)
            return { kind: "unavailable", reason: owner ? "session-ended" : "no-active-campaign" };
          owner ??= lifetime.own(token.mod, () => {});
          if (owner) token.owned = owner;
          const currentOwner = owner;
          if (!currentOwner || !lifetime.current(binding.connection, currentOwner, token))
            return { kind: "unavailable", reason: "session-ended" };

          function submit(operation: "read", amountBn?: undefined): Promise<readOutcome>;
          function submit(operation: "credit", amountBn: number): Promise<creditOutcome>;
          function submit(
            operation: "read" | "credit",
            amountBn?: number,
          ): Promise<readOutcome | creditOutcome> {
            if (!binding?.live() || !currentOwner || !token?.current)
              return Promise.resolve({ kind: "issue", reason: "session-ended" });
            const requestId = crypto.randomUUID();
            const envelope = { owner: currentOwner.key, requestId };
            const request: treasuryRequest =
              operation === "credit"
                ? { ...envelope, operation, amountBn: amountBn as number }
                : { ...envelope, operation };
            const name = treasuryName(operation);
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
                  kind: "issue",
                  reason: operation === "credit" ? "outcome-unknown" : "session-ended",
                });
              finish = lifetime.track(binding.connection, currentOwner, token, retired);
              if (!finish) {
                resolve({ kind: "issue", reason: "session-ended" });
                return;
              }
              const failure = (cause: "transport-loss" | "command-failed" | "malformed") => {
                if (!binding.live()) retired();
                else if (cause === "transport-loss" && operation === "read")
                  settle({ kind: "issue", reason: "read-failed" });
                else
                  settle({
                    kind: "issue",
                    reason: operation === "credit" ? "outcome-unknown" : "read-failed",
                  });
              };
              const receive = (value: unknown) => {
                if (!finish) return;
                if (!binding.live()) return retired();
                const result = treasuryResponse(value, request, name);
                if (result.kind === "matched") settle(result.reply.outcome);
                else if (result.kind === "unavailable")
                  settle({ kind: "issue", reason: "unavailable" });
                else if (result.kind === "refused")
                  settle({
                    kind: "issue",
                    reason: operation === "credit" ? "credit-rejected" : "read-failed",
                  });
                else failure(result.kind);
              };
              try {
                void binding.session
                  .command("executeModScriptCommand", [payload])
                  .then(receive, () => failure("transport-loss"));
              } catch {
                failure("transport-loss");
              }
            });
          }

          return {
            kind: "available",
            value: {
              read: () => submit("read"),
              creditBn: (amountBn) => submit("credit", amountBn),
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
            case "subscribe":
            case "queryView":
              value = await session[name](target, args);
              break;
            case "unsubscribe":
              value = await session.unsubscribe(target);
              break;
            case "command":
              value = await session.command(target, args);
              break;
          }
          return { ...stamp, value };
        });
    },
  };
}
