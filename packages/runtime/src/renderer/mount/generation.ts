import { once, retire } from "../../shared/dispose.js";
import type { hostBridge, roleView } from "../../shared/generation-wire.js";

type candidate = { mount(): () => void; discard(): void; committed?(close: () => void): void };

export function generationMount(
  bridge: Pick<hostBridge, "mount">,
  currentDocument: () => boolean,
  handle: string,
  load: (view: roleView) => Promise<candidate>,
) {
  let ticket = 0;
  let closed = false;
  let mounted: (() => void) | undefined;
  let pending: roleView | undefined;

  return {
    async apply(view: roleView) {
      if (closed || !currentDocument() || view.handle !== handle) return false;
      const id = ++ticket;
      pending = view;
      const current = () =>
        !closed &&
        currentDocument() &&
        ticket === id &&
        pending?.handle === view.handle &&
        pending.pairing === view.pairing &&
        pending.revision === view.revision;
      let loaded: candidate;
      try {
        loaded = await load(view);
      } catch {
        if (current()) await bridge.mount(handle, view.pairing, view.revision, view.script, false);
        return false;
      }
      if (!current()) {
        retire(loaded.discard);
        return false;
      }
      let next: () => void;
      try {
        next = once(loaded.mount());
      } catch {
        retire(loaded.discard);
        if (current()) await bridge.mount(handle, view.pairing, view.revision, view.script, false);
        return false;
      }
      let acknowledged = false;
      try {
        if (current())
          acknowledged = await bridge.mount(handle, view.pairing, view.revision, view.script, true);
      } finally {
        if (!acknowledged || !current()) retire(next);
      }
      if (!acknowledged || !current()) return false;
      const previous = mounted;
      mounted = next;
      loaded.committed?.(next);
      if (previous) retire(previous);
      return true;
    },
    detach() {
      ++ticket;
      pending = undefined;
    },
    close: once(() => {
      closed = true;
      ++ticket;
      pending = undefined;
      if (mounted) retire(mounted);
      mounted = undefined;
    }),
  };
}
