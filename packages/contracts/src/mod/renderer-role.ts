const scheme = "geomodforge";
const host = "ui";
const origin = `${scheme}://${host}`;
const prefix = `${origin}/`;

export const rendererProtocol = {
  scheme,
  host,
  origin,
  prefix,
  wildcard: `${prefix}*`,
  csp: { script: "script-src", style: "style-src", self: "'self'" },
} as const;

const scriptBasename = "ui.js";
const styleBasename = "styles.css";
export const rendererRoleRows = {
  script: {
    role: "renderer-entry",
    basename: scriptBasename,
    path: `${scheme}/${scriptBasename}`,
    suffix: `/${scriptBasename}`,
  },
  style: {
    role: "renderer-style",
    basename: styleBasename,
    path: `${scheme}/${styleBasename}`,
    suffix: `/${styleBasename}`,
  },
} as const;

const linkageField = {
  version: "version",
  wrapper: "wrapper",
  broker: "broker",
  roles: "roles",
  runtimeRange: "runtimeRange",
  pins: "pins",
  imports: "imports",
  reservedCommands: "reservedCommands",
  specifier: "specifier",
  name: "name",
  hostKey: "hostKey",
} as const;

export const rendererLinkage = {
  fields: linkageField,
  version: 1,
  specifiers: { solid: "solid-js", web: "@solidjs/web" },
  hostKey(specifier: string, name: string): string {
    return `${specifier}:${name}`;
  },
  resolveImport(
    imports: readonly { specifier: string; name: string; hostKey: string }[],
    specifier: string,
    name: string,
  ): string {
    const match = imports.find(
      (entry) => entry[linkageField.specifier] === specifier && entry[linkageField.name] === name,
    );
    if (!match) throw new Error(`Unsupported import: ${specifier}:${name}`);
    return match[linkageField.hostKey];
  },
  directory: "linkage/v1",
  manifest: "renderer-linkage.json",
  broker: "__geomodforgeRegisterV1",
  roles: { script: rendererRoleRows.script.path, optionalStyle: rendererRoleRows.style.path },
} as const;

const rendererRoles = Object.values(rendererRoleRows);

export type rendererRole = {
  [Key in keyof typeof rendererRoleRows]: Pick<(typeof rendererRoleRows)[Key], "role" | "path">;
}[keyof typeof rendererRoleRows];

export function findRendererRole(role: unknown, path: unknown): rendererRole | undefined {
  const match = rendererRoles.find((entry) => entry.role === role && entry.path === path);
  if (!match) return;
  const { basename: _basename, suffix: _suffix, ...rolePath } = match;
  return rolePath;
}

export type rendererRegistration<Page> = (page: Page) => void;
export type compiledEntry<Page> = (register: rendererRegistration<Page>) => void;

export const rendererOutlet = { attribute: "data-mods-part", value: scheme } as const;
export const rendererBridgeKey = scheme;
export const nativePresentationKey = "geomodforge.nativePresentation" as const;
