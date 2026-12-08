import { retire } from "../../shared/dispose.js";
import { checkArgs, type generationNotice, type operation } from "../../shared/generation-wire.js";
import type { launchRow, scope } from "../../shared/launch-record.js";
import { devPairing, type openFeed } from "./dev-pairing.js";
import { type documentLease, rendererRoles } from "./renderer-roles.js";
import { roleProtocol } from "./role-protocol.js";

export type frameDocument = documentLease & {
  send(subscription: string, notice: generationNotice): void;
};
type hostOptions = {
  newId(): string;
  confirm(kind: "approve" | "withdraw" | "pair", row: launchRow): Promise<boolean>;
  persist(scope: scope, approved: boolean): void;
  withdraw(handle: string): void;
  openFeed: openFeed;
};
type issued = ReturnType<ReturnType<typeof rendererRoles>["issue"]>;
type delivery = { applied?: issued; candidate?: issued; pair?: ReturnType<typeof devPairing> };

export function resourceHost(rows: readonly launchRow[], host: hostOptions) {
  const roles = rendererRoles(host.newId);
  const protocol = roleProtocol(roles.find);
  const revoked = new Set<string>();
  const confirmations = new Map<string, object>();
  const documents = new Map<
    frameDocument,
    {
      deliveries: Map<string, delivery>;
      listeners: Map<string, string>;
    }
  >();
  const byHandle = new Map(rows.map((row) => [row.public.handle, row]));

  function notify(document: frameDocument, handle: string, view: generationNotice["view"]) {
    if (!document.current()) return;
    for (const [subscription, watched] of documents.get(document)?.listeners ?? []) {
      if (watched === handle) document.send(subscription, { handle, view });
    }
  }

  function detach(state: delivery) {
    const pair = state.pair;
    delete state.pair;
    if (state.candidate?.view.pairing) {
      state.candidate.revoke();
      delete state.candidate;
    }
    if (state.applied?.view.pairing) {
      state.applied.revoke();
      delete state.applied;
    }
    if (pair) retire(pair.detach);
  }

  function stop(state: delivery) {
    state.applied?.revoke();
    state.candidate?.revoke();
    detach(state);
  }

  function forget(document: frameDocument) {
    const state = documents.get(document);
    if (!state) return;
    documents.delete(document);
    state.listeners.clear();
    for (const delivery of state.deliveries.values()) stop(delivery);
  }

  function removeListeners(listeners: Map<string, string>, handle: string) {
    for (const [subscription, watched] of listeners)
      if (watched === handle) listeners.delete(subscription);
  }

  return {
    ...protocol,
    forget,
    async invoke(document: frameDocument | undefined, operation: operation, args: unknown[]) {
      if (!document?.current() || !checkArgs(operation, args))
        throw new Error("Renderer operation refused");
      const [handle, pairing, revision, script, mounted] = args;
      const state = documents.get(document) ?? {
        deliveries: new Map<string, delivery>(),
        listeners: new Map<string, string>(),
      };
      documents.set(document, state);
      if (operation === "list") return rows.map((row) => ({ ...row.public }));
      if (operation === "unsubscribe") {
        const watched = state.listeners.get(handle as string);
        if (!watched) return false;
        state.listeners.delete(handle as string);
        const delivery = state.deliveries.get(watched);
        state.deliveries.delete(watched);
        if (delivery) stop(delivery);
        return true;
      }
      const row = typeof handle === "string" ? byHandle.get(handle) : undefined;
      if (!row || typeof handle !== "string") throw new Error("Unknown renderer row");
      let delivery = state.deliveries.get(handle);
      if (!delivery) {
        delivery = {};
        state.deliveries.set(handle, delivery);
      }
      if (operation === "subscribe") {
        if (!row.view || revoked.has(handle)) throw new Error("Renderer row unavailable");
        if ([...state.listeners.values()].includes(handle)) {
          removeListeners(state.listeners, handle);
          stop(delivery);
          state.deliveries.set(handle, {});
        }
        const subscription = host.newId();
        state.listeners.set(subscription, handle);
        return subscription;
      }
      const scope = row.scope;
      if (operation === "approve" || operation === "withdraw" || operation === "pair") {
        if (!scope || (operation === "pair" && (!row.view || revoked.has(handle) || delivery.pair)))
          return false;
        const confirmation = {};
        confirmations.set(handle, confirmation);
        if (
          !(await host.confirm(operation, row)) ||
          confirmations.get(handle) !== confirmation ||
          !document.current() ||
          documents.get(document) !== state ||
          row.scope !== scope
        )
          return false;
        if (operation === "pair") {
          const admitted = row.view;
          if (
            !admitted ||
            revoked.has(handle) ||
            delivery.pair ||
            state.deliveries.get(handle) !== delivery
          )
            return false;
          const current = delivery;
          const id = host.newId();
          current.pair = devPairing(
            { id, scope, baseline: admitted.baseline },
            admitted,
            document,
            host.openFeed,
            (revision, bytes) => {
              current.candidate?.revoke();
              current.candidate = roles.issue(document, {
                handle,
                pairing: id,
                revision,
                roles: bytes,
                unavailable: admitted.unavailable,
              });
              notify(document, handle, current.candidate.view);
            },
          );
          return true;
        }
        host.persist(scope, operation === "approve");
        if (operation === "withdraw") {
          revoked.add(handle);
          row.public.status = "approval-required";
          host.withdraw(handle);
          for (const [owner, value] of documents) {
            const tracked = value.deliveries.get(handle);
            if (tracked) {
              value.deliveries.delete(handle);
              stop(tracked);
            }
            notify(owner, handle, null);
            removeListeners(value.listeners, handle);
          }
        }
        return true;
      }
      if (operation === "detach") {
        if (!delivery.pair) return false;
        detach(delivery);
        notify(document, handle, null);
        return true;
      }
      if (!row.view || revoked.has(handle)) return operation === "view" ? null : false;
      if (operation === "view") {
        const issued = delivery.candidate ?? delivery.applied;
        if (issued) return issued.view;
        delivery.candidate = roles.issue(document, {
          handle,
          pairing: null,
          revision: 0,
          roles: row.view.roles,
          unavailable: row.view.unavailable,
        });
        return delivery.candidate.view;
      }
      const candidate = delivery.candidate;
      if (
        !candidate ||
        candidate.view.pairing !== pairing ||
        candidate.view.revision !== revision ||
        candidate.view.script !== script ||
        (candidate.view.pairing !== null && !delivery.pair?.current(candidate.view.revision))
      )
        return false;
      delete delivery.candidate;
      if (mounted) {
        delivery.applied?.revoke();
        delivery.applied = candidate;
      } else candidate.revoke();
      return true;
    },
  };
}
