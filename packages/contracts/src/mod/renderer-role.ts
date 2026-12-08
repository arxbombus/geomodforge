const rendererRoles = [
  { role: "renderer-entry", path: "geomodforge/ui.js" },
  { role: "renderer-style", path: "geomodforge/styles.css" },
] as const;

export type rendererRole = (typeof rendererRoles)[number];

export function findRendererRole(role: unknown, path: unknown): rendererRole | undefined {
  const match = rendererRoles.find((entry) => entry.role === role && entry.path === path);
  return match && { ...match };
}

export type rendererRegistration<Page> = (page: Page) => void;
export type compiledEntry<Page> = (register: rendererRegistration<Page>) => void;
