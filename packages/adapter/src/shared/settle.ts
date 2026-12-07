import type { rawFileDiagnostic } from "./install-errors.ts";

export async function settle<T>(
  use: () => T | Promise<T>,
  cleanup: readonly { operation: string; path: string; run: () => void | Promise<void> }[],
  onCleanupFailure?: (failure: rawFileDiagnostic) => void,
): Promise<{ outcome: { value: T } | { error: unknown }; failures: rawFileDiagnostic[] }> {
  let outcome: { value: T } | { error: unknown };
  try {
    outcome = { value: await use() };
  } catch (error) {
    outcome = { error };
  }

  const failures: rawFileDiagnostic[] = [];
  for (const { operation, path, run } of cleanup) {
    try {
      await run();
    } catch (cause) {
      const failure = { operation, path, cause };
      failures.push(failure);
      onCleanupFailure?.(failure);
    }
  }
  return { outcome, failures };
}
