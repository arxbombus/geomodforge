import { once, retire } from "../../shared/dispose.js";
import {
  type hostBridge,
  mountResult,
  type operations,
  type roleView,
} from "../../shared/generation-wire.js";

type candidate = {
  mount(): () => void;
  discard(): void;
  activate?(): () => void;
};

export function generationMount(
  bridge: Pick<hostBridge, "claim" | "mount" | "retry">,
  currentDocument: () => boolean,
  handle: string,
  load: (view: roleView, signal: AbortSignal) => Promise<candidate>,
  showRetry: (retry?: () => Promise<void>) => void = () => {},
) {
  let closed = false;
  let mounted: (() => void) | undefined;
  let staging: AbortController | undefined;
  let claiming = false;
  let detachPending = false;
  let queued: roleView | undefined;
  let last: string | undefined;

  function cancel() {
    staging?.abort();
    staging = undefined;
    queued = undefined;
    last = undefined;
    showRetry();
  }

  function unmount() {
    const previous = mounted;
    mounted = undefined;
    if (previous) retire(previous);
  }

  async function apply(view: roleView): Promise<boolean> {
    if (closed || !currentDocument() || view.handle !== handle || view.script === last)
      return false;
    if (claiming) {
      queued = view;
      return false;
    }
    staging?.abort();
    const attempt = new AbortController();
    staging = attempt;
    last = view.script;
    showRetry();
    const key: operations["claim"]["args"] = [handle, view.pairing, view.revision, view.script];
    const current = () => !closed && !attempt.signal.aborted && currentDocument();

    let loaded: candidate;
    try {
      loaded = await load(view, attempt.signal);
    } catch {
      if (current()) {
        attempt.abort();
        await bridge.mount(...key, mountResult.stageRejected);
      }
      return false;
    }
    if (!current()) {
      retire(loaded.discard);
      return false;
    }

    const discard = once(loaded.discard);
    claiming = true;
    let next: (() => void) | undefined;
    let accepted = false;
    try {
      if (!(await bridge.claim(...key)) || !current()) return false;
      unmount();
      let deactivate: (() => void) | undefined;
      try {
        deactivate = loaded.activate?.();
        const dispose = loaded.mount();
        next = once(() => {
          if (deactivate) retire(deactivate);
          retire(dispose);
        });
      } catch {
        if (deactivate) retire(deactivate);
        retire(discard);
        if (
          (await bridge.mount(...key, mountResult.mountFailed)) &&
          current() &&
          !queued &&
          !detachPending
        ) {
          showRetry(async () => {
            if (!current() || last !== view.script) return;
            const fresh = await bridge.retry(...key);
            if (fresh && current() && last === view.script) await apply(fresh);
          });
        }
        return false;
      }
      mounted = next;
      if (!(await bridge.mount(...key, mountResult.applied)) || !current()) return false;
      accepted = true;
      return true;
    } finally {
      if (!accepted) {
        if (next && mounted === next) mounted = undefined;
        retire(next ?? discard);
      }
      claiming = false;
      if (detachPending) {
        detachPending = false;
        cancel();
      }
      const latest = queued;
      queued = undefined;
      if (latest) void apply(latest).catch(() => {});
    }
  }

  return {
    apply,
    detach() {
      if (claiming) detachPending = true;
      else cancel();
    },
    close: once(() => {
      closed = true;
      cancel();
      unmount();
    }),
  };
}
