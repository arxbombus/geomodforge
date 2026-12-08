export const rendererLinkage = {
  specifiers: { solid: "solid-js", web: "@solidjs/web" },
  resolveImport(
    imports: readonly { specifier: string; name: string; hostKey: string }[],
    specifier: string,
    name: string,
  ): string {
    const match = imports.find((entry) => entry.specifier === specifier && entry.name === name);
    if (!match) throw new Error(`Unsupported import: ${specifier}:${name}`);
    return match.hostKey;
  },
  broker: "__geomodforgeRegisterV1",
  roles: { script: "geomodforge/ui.js", optionalStyle: "geomodforge/styles.css" },
} as const;

const rendererRoles = [
  { role: "renderer-entry", path: rendererLinkage.roles.script },
  { role: "renderer-style", path: rendererLinkage.roles.optionalStyle },
] as const;

export type rendererRole = (typeof rendererRoles)[number];

export function findRendererRole(role: unknown, path: unknown): rendererRole | undefined {
  const match = rendererRoles.find((entry) => entry.role === role && entry.path === path);
  return match && { ...match };
}

export type rendererRegistration<Page> = (page: Page) => void;
export type compiledEntry<Page> = (register: rendererRegistration<Page>) => void;
