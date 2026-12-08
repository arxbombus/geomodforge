export type diagnosticCode = `${string}/${string}`;
export type fact = string | number | boolean | null;
export type evidence =
  | { kind: "file"; path: string; field?: string }
  | { kind: "build"; label: string }
  | { kind: "operation"; name: string }
  | { kind: "comparison"; subject: string; expected: fact; observed: fact };

export type diagnostic<C extends diagnosticCode = diagnosticCode> = Readonly<{
  code: C;
  severity: "error" | "warning" | "info";
  stage: "inspect" | "build" | "install" | "activate" | "session" | "dev" | "command";
  message: string;
  evidence?: readonly evidence[];
  related?: readonly diagnostic[];
}>;
