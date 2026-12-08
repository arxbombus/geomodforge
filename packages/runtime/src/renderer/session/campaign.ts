import type { campaignKey, modSessionKey } from "@geoplanetical-modkit/contracts";
import { once, retire } from "../../shared/dispose.js";

type connection = { id: string };
type owner = { key: modSessionKey; close: () => void };
type mount = {
  mod: modSessionKey["modId"];
  generation: number;
  current: boolean;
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

  function invalidateCampaign() {
    const stamp = ++transition;
    campaign = undefined;
    const old = [...owners.values()];
    owners.clear();
    retiring++;
    try {
      for (const owner of old) retire(owner.close);
    } finally {
      retiring--;
    }
    return stamp;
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
    promote(connection: connection, sessionId: string, sessionEpoch: number) {
      if (transport !== connection || retiring) return;
      const stamp = invalidateCampaign();
      if (transition === stamp && transport === connection)
        campaign = { connectionId: connection.id, sessionId, sessionEpoch };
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
      const owner = { key: { modId, campaign: { ...campaign } }, close: once(close) };
      owners.set(modId, owner);
      return owner;
    },
    retireOwner(owner: owner) {
      if (owners.get(owner.key.modId) !== owner) return;
      owners.delete(owner.key.modId);
      retire(owner.close);
    },
    mount(mod: modSessionKey["modId"], generation: number, close: () => void): mount {
      const old = mounts.get(mod);
      const next = { mod, generation, current: true, close: once(close) };
      mounts.set(mod, next);
      if (old) {
        old.current = false;
        retire(old.close);
      }
      return next;
    },
    closeMount(mount: mount) {
      if (mounts.get(mount.mod) !== mount) return;
      mounts.delete(mount.mod);
      mount.current = false;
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
      const live = () =>
        nativeLive() &&
        transport === connection &&
        campaign?.connectionId === key.campaign.connectionId &&
        campaign.sessionId === key.campaign.sessionId &&
        campaign.sessionEpoch === key.campaign.sessionEpoch &&
        owners.get(key.modId) === owner &&
        mount.current &&
        mounts.get(key.modId) === mount &&
        generation === mount.generation;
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
