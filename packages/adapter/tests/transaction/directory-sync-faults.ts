import type { FileHandle } from "node:fs/promises";

export function ioError(code: string) {
  return Object.assign(new Error(code), { code });
}

export function injectSyncCloseFaults(
  file: FileHandle,
  trace: string[],
  faults: { sync: Error | undefined; close: Error | undefined },
) {
  const sync = file.sync.bind(file);
  const close = file.close.bind(file);
  const observed = { syncLimited: false };
  file.sync = async () => {
    trace.push("sync");
    if (faults.sync) throw faults.sync;
    try {
      await sync();
      trace.push("sync fulfilled");
    } catch (cause) {
      observed.syncLimited =
        process.platform === "win32" && (cause as NodeJS.ErrnoException).code === "EPERM";
      throw cause;
    }
  };
  file.close = async () => {
    await close();
    trace.push("close");
    if (faults.close) throw faults.close;
  };
  return observed;
}
