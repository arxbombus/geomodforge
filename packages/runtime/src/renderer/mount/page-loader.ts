import type { authorContext, pageDefinition } from "@geomodforge/sdk";
import { render } from "@solidjs/web";
import { once } from "../../shared/dispose.js";
import type { roleView } from "../../shared/generation-wire.js";
import { pageEvent } from "../../shared/generation-wire.js";

export type importPage = (
  url: string,
  signal: AbortSignal,
  qualification?: roleView["qualification"],
) => Promise<pageDefinition>;

export async function loadPage(
  parent: HTMLElement,
  view: roleView,
  importPage: importPage,
  context: authorContext,
  signal: AbortSignal,
) {
  const document = parent.ownerDocument;
  const container = document.createElement("div");
  container.hidden = true;
  const shadow = container.attachShadow({ mode: "open" });
  const title = document.createElement("h3");
  const root = document.createElement("div");
  shadow.append(title, root);
  const discard = once(() => container.remove());
  signal.addEventListener(pageEvent.abort, discard, { once: true });
  parent.append(container);
  try {
    const style = view.style;
    const stylesheet = style
      ? new Promise<void>((resolve, reject) => {
          const link = document.createElement("link");
          link.rel = "stylesheet";
          link.href = style;
          const finish = (error?: Error) => {
            signal.removeEventListener(pageEvent.abort, abort);
            link.onload = link.onerror = null;
            if (error) reject(error);
            else resolve();
          };
          const abort = () => finish(new Error("Geo ModForge stylesheet load aborted"));
          if (signal.aborted) return abort();
          signal.addEventListener(pageEvent.abort, abort, { once: true });
          link.onload = () => finish();
          link.onerror = () => finish(new Error("Unable to load the Geo ModForge stylesheet"));
          shadow.prepend(link);
        })
      : undefined;
    const [page] = await Promise.all([
      importPage(view.script, signal, view.qualification),
      stylesheet,
    ]);
    if (signal.aborted) throw new Error("Geo ModForge page load aborted");
    title.textContent = page.title;
    return {
      mount() {
        const dispose = render(() => page.component({ context }), root);
        const close = once(() => {
          try {
            dispose();
          } finally {
            discard();
          }
        });
        container.hidden = false;
        return close;
      },
      discard,
    };
  } catch (error) {
    discard();
    throw error;
  } finally {
    signal.removeEventListener(pageEvent.abort, discard);
  }
}
