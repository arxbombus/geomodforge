import { pairingRecord, rendererRoleRows } from "@geomodforge/contracts";
import { once } from "../../shared/dispose.js";
import {
  type admittedView,
  type roleBytes,
  type scope,
  scopeKey,
} from "../../shared/launch-record.js";
import type { documentLease } from "./renderer-roles.js";

export type invitation = {
  [pairingRecord.fields.id]: string;
  [pairingRecord.fields.scope]: scope;
  [pairingRecord.fields.baseline]: string;
};
export type snapshot = invitation & { [pairingRecord.fields.revision]: number; roles: roleBytes };
export type openFeed = (
  invitation: invitation,
  publish: (read: () => Promise<snapshot>) => Promise<void>,
) => () => void;

export function devPairing(
  invite: invitation,
  admitted: admittedView,
  document: documentLease,
  open: openFeed,
  publish: (revision: number, roles: roleBytes) => void,
) {
  let live = true;
  let revision = 0;
  function current(candidate: number) {
    return live && document.current() && candidate === revision;
  }
  const close = once(
    open(invite, async (read) => {
      try {
        const snapshot = await read();
        if (
          !live ||
          !document.current() ||
          snapshot.id !== invite.id ||
          scopeKey(snapshot.scope) !== scopeKey(admitted.scope) ||
          snapshot.baseline !== admitted.baseline ||
          !Number.isSafeInteger(snapshot.revision) ||
          snapshot.revision <= revision ||
          !snapshot.roles.has(rendererRoleRows.script.role) ||
          [...snapshot.roles.keys()].some(
            (role) => role !== rendererRoleRows.script.role && role !== rendererRoleRows.style.role,
          )
        )
          return;
        const roles = new Map<Parameters<roleBytes["get"]>[0], Uint8Array>();
        for (const { role } of Object.values(rendererRoleRows)) {
          const bytes = snapshot.roles.get(role);
          if (bytes) roles.set(role, Uint8Array.from(bytes));
        }
        revision = snapshot.revision;
        publish(revision, roles);
      } catch {
        // A failed or incomplete feed read leaves the last applied view live.
      }
    }),
  );
  return {
    id: invite.id,
    current,
    detach() {
      live = false;
      close();
    },
  };
}
