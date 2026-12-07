import { execFile } from "node:child_process";
import { win32 } from "node:path";
import { promisify } from "node:util";
import { detail, refusal } from "../../transaction/installer-lock.ts";

const runTasklist = promisify(execFile);
const tasklistRow = /^"([^"]+)","\d+","(?:[^"]|"")*","\d+","(?:[^"]|"")*"$/;

export async function inspectGameState(executable: string, run = runTasklist) {
  const name = win32.basename(executable);
  try {
    if (!/^[\w .-]+\.exe$/i.test(name)) throw new Error("Invalid executable name.");
    const { stdout, stderr } = await run(
      win32.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tasklist.exe"),
      ["/FI", `IMAGENAME eq ${name}`, "/FO", "CSV", "/NH"],
      { timeout: 5_000, maxBuffer: 1024 * 1024, windowsHide: true },
    );
    if (stderr) throw new Error(stderr);
    const rows = stdout.split(/\r?\n/).filter((line) => line.startsWith('"'));
    if (rows.some((row) => tasklistRow.exec(row)?.[1]?.toLowerCase() === name.toLowerCase())) {
      return refusal(
        "game-running",
        executable,
        "A process with the target image name is running.",
      );
    }
    if (rows.length) throw new Error("Unexpected tasklist CSV output.");
  } catch (error) {
    return refusal("game-state-unknown", executable, detail(error));
  }
}
