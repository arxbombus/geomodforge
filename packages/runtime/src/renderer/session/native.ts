import { once } from "../../shared/dispose.js";
import { campaignSession } from "./campaign.js";

type nativeSession = {
  client: {
    worker: { id: string };
    sessionEpoch: number;
    closed: boolean;
    status?: { sessionId: number | null; sessionEpoch: number };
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
      const connection = lifetime.connect(transport);
      const live = () => {
        if (active?.connection !== connection) return false;
        if (
          session.client === client &&
          !client.closed &&
          client.worker.id === transport &&
          client.sessionEpoch === epoch &&
          client.status?.sessionId === stamp.sessionId &&
          client.status.sessionEpoch === epoch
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
      active = { session, connection, live, close };
      lifetime.promote(connection, id, epoch);
      return result;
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
