import type { roleView } from "../../shared/generation-wire.js";
import type { roleBytes } from "../../shared/launch-record.js";

export type documentLease = { current(): boolean };

type resource = {
  document: documentLease;
  bytes: Uint8Array;
  mime: string;
};

export function rendererRoles(newId: () => string) {
  const resources = new Map<string, resource>();
  return {
    issue(
      document: documentLease,
      input: {
        handle: string;
        pairing: string | null;
        revision: number;
        roles: roleBytes;
        unavailable: readonly string[];
        treasury: roleView["treasury"];
      },
    ) {
      const root = `geomodforge://ui/${newId()}`;
      const script = `${root}/ui.js`;
      const style = `${root}/styles.css`;
      const js = input.roles.get("renderer-entry");
      if (!js || !document.current()) throw new Error("Renderer view unavailable");
      resources.set(script, { document, bytes: js, mime: "text/javascript; charset=utf-8" });
      const css = input.roles.get("renderer-style");
      if (css) resources.set(style, { document, bytes: css, mime: "text/css; charset=utf-8" });
      const view: roleView = {
        handle: input.handle,
        pairing: input.pairing,
        revision: input.revision,
        unavailable: input.unavailable,
        treasury: input.treasury,
        script,
        ...(css && { style }),
      };
      return {
        input,
        view,
        revoke() {
          resources.delete(script);
          resources.delete(style);
        },
      };
    },
    find(url: string, method: string) {
      const resource = resources.get(url);
      return method === "GET" && resource?.document.current() ? resource : undefined;
    },
  };
}
