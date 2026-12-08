export type buildModRequest = {
  projectDirectory: string;
  tsxEntry: string;
  cssEntry?: string;
  runtimeDirectory: string;
  destination: string;
};

export const authoringBuildCodes = {
  project: "authoring/project",
  compile: "authoring/compile",
  package: "authoring/package",
} as const;

export type authoringBuildCode = (typeof authoringBuildCodes)[keyof typeof authoringBuildCodes];

export const authoredProject = {
  config: "geomodforge.config.ts",
  mod: "mod",
  page: "page",
  sdkVersion: "sdkVersion",
} as const;

export type compiledPage = { script: string; style?: Uint8Array };
