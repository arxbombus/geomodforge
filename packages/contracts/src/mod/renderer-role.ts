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

const broker = "__geomodforgeRegisterV1";
const authorTransform = { compiler: "native", solid: { generate: "dom" } } as const;

const linkageField = {
  authorTransform: "authorTransform",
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

const browserSpecifiers = { solid: "solid-js", web: "@solidjs/web" } as const;
const signalsSpecifier = "@solidjs/signals" as const;

export const rendererLinkage = {
  fields: linkageField,
  version: 1,
  specifiers: browserSpecifiers,
  implementationPackages: [...Object.values(browserSpecifiers), signalsSpecifier],
  toolSpecifiers: { plugin: "@solidjs/vite-plugin", compiler: "@solidjs/compiler" },
  pinKeys: { plugin: "plugin", compiler: "compiler", solid: "solid", web: "web" },
  authorTransform,
  wrapper: `globalThis.${broker}(document.currentScript, factory)`,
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
  broker,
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

export type rendererLinkageManifest = Pick<
  typeof rendererLinkage,
  "version" | "broker" | "wrapper" | "roles" | "authorTransform"
> & {
  runtimeRange: string;
  pins: Record<keyof typeof rendererLinkage.pinKeys, string>;
  imports: Parameters<typeof rendererLinkage.resolveImport>[0];
  reservedCommands: readonly string[];
};

export const ipcOperation = {
  list: "list",
  view: "view",
  subscribe: "subscribe",
  unsubscribe: "unsubscribe",
  approve: "approve",
  withdraw: "withdraw",
  pair: "pair",
  detach: "detach",
  claim: "claim",
  retry: "retry",
  mount: "mount",
} as const;
