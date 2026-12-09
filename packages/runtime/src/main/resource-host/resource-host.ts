import { qualificationSignal, rendererRoleRows } from "@geomodforge/contracts";
import { retire } from "../../shared/dispose.js";
import {
  checkArgs,
  generationEvent,
  type generationNotice,
  ipcOperation,
  mountResult,
  type operation,
  rowStatus,
} from "../../shared/generation-wire.js";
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
  observe?: (record: qualificationSignal) => void;
  digestRole?: (value: Uint8Array) => string;
};
type issued = ReturnType<ReturnType<typeof rendererRoles>["issue"]>;
type publication = issued["input"];
type delivery = {
  applied?: issued;
  candidate?: issued;
  claimed?: issued;
  detachPending?: boolean;
  failed?: issued;
  queued?: publication;
  pair?: ReturnType<typeof devPairing>;
};

export function resourceHost(rows: readonly launchRow[], host: hostOptions) {
  const roles = rendererRoles(host.newId, host.observe && host.digestRole);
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

  function notify(document: frameDocument, notice: generationNotice) {
    if (!document.current()) return;
    for (const [subscription, watched] of documents.get(document)?.listeners ?? []) {
      if (watched === notice.handle) document.send(subscription, notice);
    }
  }

  function publish(document: frameDocument, state: delivery, input: publication) {
    if (state.detachPending) return;
    delete state.failed;
    if (state.claimed) {
      state.queued = input;
      return;
    }
    state.candidate?.revoke();
    state.candidate = roles.issue(document, input);
    notify(document, {
      handle: input.handle,
      kind: generationEvent.publication,
      view: state.candidate.view,
    });
  }

  function detach(state: delivery) {
    const pair = state.pair;
    delete state.pair;
    delete state.detachPending;
    delete state.queued;
    delete state.failed;
    state.candidate?.revoke();
    delete state.candidate;
    delete state.claimed;
    if (pair) retire(pair.detach);
  }

  function stop(state: delivery) {
    state.applied?.revoke();
    delete state.applied;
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
      const [handle, pairing, revision, script, result] = args;
      const state = documents.get(document) ?? {
        deliveries: new Map<string, delivery>(),
        listeners: new Map<string, string>(),
      };
      documents.set(document, state);
      if (operation === ipcOperation.list) return rows.map((row) => ({ ...row.public }));
      if (operation === ipcOperation.unsubscribe) {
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
      if (operation === ipcOperation.subscribe) {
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
      if (
        operation === ipcOperation.approve ||
        operation === ipcOperation.withdraw ||
        operation === ipcOperation.pair
      ) {
        if (
          !scope ||
          (operation === ipcOperation.pair && (!row.view || revoked.has(handle) || delivery.pair))
        )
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
        if (operation === ipcOperation.pair) {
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
            (revision, bytes) =>
              publish(document, current, {
                handle,
                owner: row.public.id,
                pairing: id,
                revision,
                roles: bytes,
                unavailable: admitted.unavailable,
                treasury: admitted.treasury,
              }),
          );
          return true;
        }
        host.persist(scope, operation === ipcOperation.approve);
        if (operation === ipcOperation.withdraw) {
          revoked.add(handle);
          row.public.status = rowStatus.approvalRequired;
          host.withdraw(handle);
          for (const [owner, value] of documents) {
            const tracked = value.deliveries.get(handle);
            if (tracked) {
              value.deliveries.delete(handle);
              stop(tracked);
            }
            notify(owner, { handle, kind: generationEvent.withdrawn, view: null });
            removeListeners(value.listeners, handle);
          }
        }
        return true;
      }
      if (operation === ipcOperation.detach) {
        if (!delivery.pair || delivery.detachPending) return false;
        if (delivery.claimed) {
          delivery.detachPending = true;
          delete delivery.queued;
          retire(delivery.pair.detach);
        } else {
          detach(delivery);
          notify(document, { handle, kind: generationEvent.detached, view: null });
        }
        return true;
      }
      if (!row.view || revoked.has(handle))
        return operation === ipcOperation.view || operation === ipcOperation.retry ? null : false;
      if (operation === ipcOperation.view) {
        const issued = delivery.candidate ?? delivery.applied;
        if (issued) return issued.view;
        if (delivery.failed) return null;
        delivery.candidate = roles.issue(document, {
          handle,
          owner: row.public.id,
          pairing: null,
          revision: 0,
          roles: row.view.roles,
          unavailable: row.view.unavailable,
          treasury: row.view.treasury,
        });
        return delivery.candidate.view;
      }
      const matches = (item: issued | undefined): item is issued =>
        !!item &&
        item.view.pairing === pairing &&
        item.view.revision === revision &&
        item.view.script === script;
      if (operation === ipcOperation.retry) {
        if (
          !matches(delivery.failed) ||
          (pairing !== null && !delivery.pair?.current(delivery.failed.view.revision))
        )
          return null;
        delivery.candidate = roles.issue(document, delivery.failed.input);
        delete delivery.failed;
        return delivery.candidate.view;
      }
      const candidate = delivery.candidate;
      if (!matches(candidate)) return false;
      if (operation === ipcOperation.claim) {
        if (
          delivery.claimed ||
          (pairing !== null && !delivery.pair?.current(candidate.view.revision))
        )
          return false;
        delivery.claimed = candidate;
        return true;
      }
      if (result === mountResult.stageRejected ? delivery.claimed : delivery.claimed !== candidate)
        return false;

      delete delivery.candidate;
      delete delivery.claimed;
      if (result === mountResult.applied) {
        delivery.applied?.revoke();
        delivery.applied = candidate;
        if (host.observe && host.digestRole) {
          const digest = host.digestRole;
          host.observe({
            kind: qualificationSignal.mount,
            owner: row.public.id,
            revision: candidate.view.revision,
            paired: candidate.view.pairing !== null,
            roles: Object.values(rendererRoleRows).flatMap(({ path, role }) => {
              const bytes = candidate.input.roles.get(role);
              return bytes ? [{ path, bytes: bytes.length, sha256: digest(bytes) }] : [];
            }),
          });
        }
      } else {
        candidate.revoke();
        if (result === mountResult.mountFailed) {
          delivery.applied?.revoke();
          delete delivery.applied;
          delivery.failed = candidate;
        }
      }
      if (delivery.detachPending) {
        detach(delivery);
        notify(document, { handle, kind: generationEvent.detached, view: null });
        return true;
      }
      const queued = delivery.queued;
      delete delivery.queued;
      if (queued) publish(document, delivery, queued);
      return true;
    },
  };
}
