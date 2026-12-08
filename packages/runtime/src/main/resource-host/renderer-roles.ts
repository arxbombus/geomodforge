import { rendererProtocol, rendererRoleRows } from "@geomodforge/contracts";
import type { roleView } from "../../shared/generation-wire.js";
import type { roleBytes } from "../../shared/launch-record.js";

export type documentLease = { current(): boolean };

const roleMethod = "GET";
const roleMime = {
  script: "text/javascript; charset=utf-8",
  style: "text/css; charset=utf-8",
} as const;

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
      const root = `${rendererProtocol.prefix}${newId()}`;
      const script = `${root}${rendererRoleRows.script.suffix}`;
      const style = `${root}${rendererRoleRows.style.suffix}`;
      const js = input.roles.get(rendererRoleRows.script.role);
      if (!js || !document.current()) throw new Error("Renderer view unavailable");
      resources.set(script, { document, bytes: js, mime: roleMime.script });
      const css = input.roles.get(rendererRoleRows.style.role);
      if (css) resources.set(style, { document, bytes: css, mime: roleMime.style });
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
      return method === roleMethod && resource?.document.current() ? resource : undefined;
    },
  };
}
