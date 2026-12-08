import type { campaignKey, modSessionKey } from "@geomodforge/contracts";
import { once, retire } from "../../shared/dispose.js";

type connection = { id: string };
type owner = { key: modSessionKey; close: () => void; pending: Set<() => void> };
type mount = {
  mod: modSessionKey["modId"];
  generation: number;
  current: boolean;
  owned?: owner;
  pending: Set<() => void>;
  close: () => void;
};
type requestStamp = { operation: string; request: number; key: modSessionKey };
type delivery = requestStamp & { value: unknown };

export function campaignSession() {
  let transport: connection | undefined;
  let campaign: campaignKey | undefined;
  let transition = 0;
  let request = 0;
  let retiring = 0;
  const owners = new Map<modSessionKey["modId"], owner>();
  const mounts = new Map<modSessionKey["modId"], mount>();

  function cancel(target: owner | mount) {
    for (const complete of target.pending) complete();
  }

  function isLive(connection: connection, owner: owner, mount: mount, generation: number) {
    const { key } = owner;
    return (
      transport === connection &&
      campaign?.connectionId === key.campaign.connectionId &&
      campaign.sessionId === key.campaign.sessionId &&
      campaign.sessionEpoch === key.campaign.sessionEpoch &&
      owners.get(key.modId) === owner &&
      mount.current &&
      mounts.get(key.modId) === mount &&
      generation === mount.generation
    );
  }

  function invalidateCampaign() {
    const stamp = ++transition;
    campaign = undefined;
    const old = [...owners.values()];
    owners.clear();
    retiring++;
    try {
      for (const owner of old) {
        cancel(owner);
        retire(owner.close);
      }
    } finally {
      retiring--;
    }
    return stamp;
  }

  function retireOwner(owner: owner) {
    if (owners.get(owner.key.modId) !== owner) return;
    owners.delete(owner.key.modId);
    cancel(owner);
    retire(owner.close);
  }

  return {
    connect(id: string): connection {
      const next = { id };
      transport = undefined;
      const stamp = invalidateCampaign();
      if (transition === stamp) transport = next;
      return next;
    },
    disconnect(connection: connection) {
      if (transport !== connection) return;
      transport = undefined;
      invalidateCampaign();
    },
    promote(
      connection: connection,
      sessionId: string,
      sessionEpoch: number,
      connectionId = connection.id,
    ) {
      if (transport !== connection || retiring) return;
      const stamp = invalidateCampaign();
      if (transition === stamp && transport === connection)
        campaign = { connectionId, sessionId, sessionEpoch };
    },
    lost(connection: connection, sessionId: string, sessionEpoch: number) {
      if (
        transport === connection &&
        campaign?.sessionId === sessionId &&
        campaign.sessionEpoch === sessionEpoch
      )
        invalidateCampaign();
    },
    own(modId: modSessionKey["modId"], close: () => void): owner | undefined {
      if (!campaign || owners.has(modId)) return;
      const owner = {
        key: { modId, campaign: { ...campaign } },
        close: once(close),
        pending: new Set<() => void>(),
      };
      owners.set(modId, owner);
      return owner;
    },
    retireOwner,
    mount(mod: modSessionKey["modId"], generation: number, close: () => void): mount {
      const old = mounts.get(mod);
      const next = {
        mod,
        generation,
        current: true,
        close: once(close),
        pending: new Set<() => void>(),
      };
      mounts.set(mod, next);
      if (old) {
        old.current = false;
        cancel(old);
        if (old.owned) retireOwner(old.owned);
        retire(old.close);
      }
      return next;
    },
    closeMount(mount: mount) {
      if (mounts.get(mount.mod) !== mount) return;
      mounts.delete(mount.mod);
      mount.current = false;
      cancel(mount);
      if (mount.owned) retireOwner(mount.owned);
      retire(mount.close);
    },
    prepare(
      connection: connection,
      owner: owner,
      mount: mount,
      generation: number,
      operation: string,
      nativeLive: () => boolean,
    ) {
      const key = owner.key;
      const stamp = { operation, request: ++request, key };
      const live = () => nativeLive() && isLive(connection, owner, mount, generation);
      let dispatched = false;
      return async (send: (stamp: requestStamp) => Promise<delivery>) => {
        if (dispatched || !live()) return;
        dispatched = true;
        try {
          const reply = await send(stamp);
          if (
            live() &&
            reply.key === key &&
            reply.operation === operation &&
            reply.request === stamp.request
          )
            return reply.value;
        } catch (error) {
          if (live()) throw error;
        }
      };
    },
    current(connection: connection, owner: owner, mount: mount) {
      return isLive(connection, owner, mount, mount.generation);
    },
    track(connection: connection, owner: owner, mount: mount, complete: () => void) {
      if (!isLive(connection, owner, mount, mount.generation)) return;
      owner.pending.add(complete);
      mount.pending.add(complete);
      return () => {
        owner.pending.delete(complete);
        mount.pending.delete(complete);
      };
    },
    dispatch(
      connection: connection,
      owner: owner,
      mount: mount,
      generation: number,
      operation: string,
      send: (stamp: requestStamp) => Promise<delivery>,
    ) {
      return this.prepare(connection, owner, mount, generation, operation, () => true)(send);
    },
  };
}
