export type diagnosticCode = `${string}/${string}`;
export type fact = string | number | boolean | null;
export type evidence =
  | { kind: typeof evidenceKind.file; path: string; field?: string }
  | { kind: typeof evidenceKind.build; label: string }
  | { kind: typeof evidenceKind.operation; name: string }
  | { kind: typeof evidenceKind.comparison; subject: string; expected: fact; observed: fact };

export type diagnostic<C extends diagnosticCode = diagnosticCode> = Readonly<{
  code: C;
  severity:
    | typeof diagnosticSeverity.error
    | typeof diagnosticSeverity.warning
    | typeof diagnosticSeverity.info;
  stage:
    | typeof diagnosticStage.inspect
    | typeof diagnosticStage.build
    | typeof diagnosticStage.install
    | typeof diagnosticStage.activate
    | typeof diagnosticStage.session
    | typeof diagnosticStage.dev
    | typeof diagnosticStage.command;
  message: string;
  evidence?: readonly evidence[];
  related?: readonly diagnostic[];
}>;

export const diagnosticSeverity = {
  error: "error",
  warning: "warning",
  info: "info",
} as const;

export const diagnosticStage = {
  inspect: "inspect",
  build: "build",
  install: "install",
  activate: "activate",
  session: "session",
  dev: "dev",
  command: "command",
} as const;

export const evidenceKind = {
  file: "file",
  build: "build",
  operation: "operation",
  comparison: "comparison",
} as const;
