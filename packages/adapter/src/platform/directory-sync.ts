import type { FileHandle } from "node:fs/promises";
import { errorCode } from "../transaction/installer-lock.ts";

export async function syncJournalDirectory(handle: FileHandle) {
  try {
    await handle.sync();
  } catch (error) {
    if (process.platform !== "win32" || errorCode(error) !== "EPERM") throw error;
    return "EPERM";
  }
}
