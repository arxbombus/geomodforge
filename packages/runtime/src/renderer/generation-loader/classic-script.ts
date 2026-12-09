import {
  type compiledEntry,
  type qualificationIdentity,
  qualificationSignal,
  rendererLinkage,
  rendererRoleRows,
} from "@geomodforge/contracts";
import type { pageDefinition } from "@geomodforge/sdk";
import { pageEvent } from "../../shared/generation-wire.js";

type factory = (imports: Readonly<Record<string, unknown>>) => compiledEntry<pageDefinition>;
type browser = Pick<Window, "document" | "addEventListener" | "removeEventListener">;

export function classicScript(
  window: browser,
  hostImports: Parameters<factory>[0],
  observe?: (
    kind: typeof qualificationSignal.evaluation | typeof qualificationSignal.registration,
    identity: qualificationIdentity,
    registrations: readonly string[],
  ) => void,
) {
  const document = window.document;
  const pending = new WeakMap<HTMLScriptElement, (factory: factory) => void>();
  Object.defineProperty(window, rendererLinkage.broker, {
    value(element: HTMLScriptElement, factory: factory) {
      if (document.currentScript !== element || element?.ownerDocument !== document)
        throw new Error("Foreign Geo ModForge script registration");
      const receive = pending.get(element);
      if (!receive) throw new Error("Stale Geo ModForge script registration");
      receive(factory);
    },
  });
  return (url: string, signal: AbortSignal, identity?: qualificationIdentity) =>
    new Promise<pageDefinition>((resolve, reject) => {
      const element = document.createElement("script");
      let page: pageDefinition | undefined;
      let failure: Error | undefined;
      let called = false;
      const rejectRegistration = () => {
        failure ??= new Error("Invalid Geo ModForge page registration");
        throw failure;
      };
      pending.set(element, (factory) => {
        if (called) rejectRegistration();
        called = true;
        let open = true;
        try {
          if (identity) observe?.(qualificationSignal.evaluation, identity, []);
          factory(hostImports)((value) => {
            if (
              !open ||
              page ||
              typeof value?.title !== "string" ||
              typeof value.component !== "function"
            )
              rejectRegistration();
            page = value;
            if (identity)
              observe?.(qualificationSignal.registration, identity, [rendererRoleRows.script.path]);
          });
        } catch {
          failure ??= new Error("Geo ModForge page registration failed");
        } finally {
          open = false;
        }
      });
      function cleanup() {
        pending.delete(element);
        signal.removeEventListener(pageEvent.abort, abort);
        window.removeEventListener(pageEvent.error, evaluationError);
        element.onload = element.onerror = null;
        element.remove();
      }
      function evaluationError(event: Event) {
        if ((event as ErrorEvent).filename === url || document.currentScript === element)
          failure ??= new Error("Geo ModForge script evaluation failed");
      }
      function abort() {
        cleanup();
        reject(new Error("Geo ModForge script load aborted"));
      }
      element.onload = () => {
        cleanup();
        if (failure || !page)
          reject(failure ?? new Error("Missing Geo ModForge page registration"));
        else resolve(page);
      };
      element.onerror = () => {
        cleanup();
        reject(new Error("Unable to load the Geo ModForge script"));
      };
      if (signal.aborted) return abort();
      signal.addEventListener(pageEvent.abort, abort, { once: true });
      window.addEventListener(pageEvent.error, evaluationError);
      element.src = url;
      document.head.append(element);
    });
}
