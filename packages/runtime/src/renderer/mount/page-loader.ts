import type { compiledEntry } from "@geoplanetical-modkit/contracts";
import type { pageDefinition } from "@geoplanetical-modkit/sdk";
import { render } from "@solidjs/web";
import type { roleView } from "../../shared/generation-wire.js";

export type importPage = (url: string) => Promise<{ register: compiledEntry<pageDefinition> }>;

export async function loadPage(parent: HTMLElement, view: roleView, importPage: importPage) {
  const container = parent.ownerDocument.createElement("div");
  container.hidden = true;
  const shadow = container.attachShadow({ mode: "open" });
  const root = parent.ownerDocument.createElement("div");
  shadow.append(root);
  try {
    const module = await importPage(view.script);
    let page: pageDefinition | undefined;
    module.register((value) => {
      if (page) throw new Error("Duplicate ModKit page registration");
      page = value;
    });
    if (!page) throw new Error("Missing ModKit page registration");
    const { component } = page;
    parent.append(container);
    if (view.style) {
      const link = parent.ownerDocument.createElement("link");
      link.rel = "stylesheet";
      link.href = view.style;
      await new Promise<void>((resolve, reject) => {
        link.onload = () => resolve();
        link.onerror = () => reject(new Error("Unable to load the ModKit stylesheet"));
        shadow.prepend(link);
      });
    }
    return {
      mount() {
        const dispose = render(
          () =>
            component({
              context: {
                treasury: () => ({ kind: "unavailable", reason: "unavailable-on-build" }),
              },
            }),
          root,
        );
        container.hidden = false;
        return () => {
          try {
            dispose();
          } finally {
            container.remove();
          }
        };
      },
      discard: () => container.remove(),
    };
  } catch (error) {
    container.remove();
    throw error;
  }
}
