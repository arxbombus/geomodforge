export function refusal<R extends string>(reason: R, path: string, detail: string) {
  return { status: "refused" as const, reason, path, detail };
}

export function detail(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

export function errorCode(error: unknown) {
  return (error as NodeJS.ErrnoException | null)?.code;
}

export class InputMismatch extends Error {
  readonly expected: string | number;
  readonly observed: string | number;

  constructor(expected: string | number, observed: string | number, label: string) {
    super(`${label} mismatch`);
    this.expected = expected;
    this.observed = observed;
  }
}

export function checkValue(expected: string | number, observed: string | number, label: string) {
  if (expected !== observed) throw new InputMismatch(expected, observed, label);
}

export type rawFileDiagnostic = { operation: string; path: string; cause: unknown };

export type fileDiagnostic = rawFileDiagnostic & { reason?: "input-changed" | "stage-failed" };

export class InputChanged extends Error {}

export class ContextualError extends Error {
  readonly operation: string;
  readonly path: string;
  readonly secondary: readonly rawFileDiagnostic[];

  constructor(
    operation: string,
    path: string,
    message: string,
    cause: unknown,
    secondary: readonly rawFileDiagnostic[] = [],
  ) {
    super(message, { cause });
    this.operation = operation;
    this.path = path;
    this.secondary = secondary;
  }
}
