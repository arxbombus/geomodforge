import {
  type diagnostic,
  diagnosticSeverity,
  type diagnosticStage,
  evidenceKind,
  installerDiagnostic,
  type pristineRole,
} from "@geomodforge/contracts";

export class InputChanged extends Error {
  readonly path: string;

  constructor(path: string, cause?: unknown) {
    super(`Input changed after verification: ${path}`, { cause });
    this.path = path;
  }
}

type code = (typeof installerDiagnostic)[keyof typeof installerDiagnostic];
type evidence = NonNullable<diagnostic["evidence"]>;
type stage = (typeof diagnosticStage)[keyof typeof diagnosticStage];

export class InspectionFailure extends Error {
  readonly code: code;
  readonly details: evidence;

  constructor(code: code, message: string, details: evidence = [], cause?: unknown) {
    super(message, { cause });
    this.code = code;
    this.details = details;
  }
}

export class ReportedFailure extends Error {
  readonly diagnostic: diagnostic;

  constructor(diagnostic: diagnostic) {
    super(diagnostic.message);
    this.diagnostic = diagnostic;
  }
}

export class FileFailure extends Error {
  readonly path: string;
  readonly role: pristineRole | undefined;

  constructor(path: string, cause: unknown, role?: pristineRole) {
    super(cause instanceof Error ? cause.message : String(cause), { cause });
    this.path = path;
    this.role = role;
  }
}

export function comparison(
  subject: string,
  expected: string | number | null,
  observed: string | number | null,
) {
  return { kind: evidenceKind.comparison, subject, expected, observed } as const;
}

type context = {
  path: string;
  role?: pristineRole | undefined;
  stage: stage;
  fallback: code;
  initial: boolean;
};

export function failureDiagnostic(error: unknown, context: context): diagnostic {
  if (error instanceof ReportedFailure) return error.diagnostic;
  if (error instanceof FileFailure)
    return failureDiagnostic(error.cause, {
      ...context,
      path: error.path,
      role: error.role ?? context.role,
    });
  if (error instanceof SuppressedError) {
    const primary = failureDiagnostic(error.suppressed, context);
    const cleanup = failureDiagnostic(error.error, context);
    const { related, ...single } = cleanup;
    return {
      ...primary,
      related: [
        ...(primary.related ?? []),
        { ...single, code: installerDiagnostic.cleanup },
        ...(related ?? []),
      ],
    };
  }
  const cause = error as (NodeJS.ErrnoException & { signal?: string; stderr?: string }) | undefined;
  const nested =
    error instanceof Error && error.cause !== undefined
      ? failureDiagnostic(error.cause, context)
      : undefined;
  const code =
    error instanceof InspectionFailure
      ? error.code
      : error instanceof InputChanged
        ? installerDiagnostic.changed
        : cause?.code === "ENOENT"
          ? context.initial
            ? installerDiagnostic.missing
            : installerDiagnostic.changed
          : (nested?.code ?? context.fallback);
  return {
    code,
    message: error instanceof Error ? error.message : String(error),
    severity: diagnosticSeverity.error,
    stage: context.stage,
    evidence: [
      ...(nested?.evidence ?? [
        { kind: evidenceKind.file, path: cause?.path ?? context.path } as const,
      ]),
      ...(context.role && !nested ? [comparison("role", context.role, context.role)] : []),
      ...(error instanceof InspectionFailure ? error.details : []),
      ...(cause?.code !== undefined && !(error instanceof InspectionFailure)
        ? [comparison("error code", null, cause.code)]
        : []),
      ...(cause?.signal ? [comparison("signal", null, cause.signal)] : []),
      ...(cause?.stderr ? [comparison("stderr", null, cause.stderr)] : []),
    ],
    ...(nested?.related ? { related: nested.related } : {}),
  };
}
