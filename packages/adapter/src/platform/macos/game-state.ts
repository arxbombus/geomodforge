import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { detail, refusal } from "../../transaction/installer-lock.ts";

const runPgrep = promisify(execFile);

export async function inspectGameState(executable: string, run = runPgrep) {
  try {
    const { stdout, stderr } = await run("/usr/bin/pgrep", ["-x", "Geoplanetical"], {
      timeout: 5_000,
      maxBuffer: 64 * 1024,
    });
    if (stderr || !/^[1-9]\d*(?:\n[1-9]\d*)*\n?$/.test(stdout)) {
      throw new Error("Unexpected pgrep output.");
    }
    return refusal("game-running", executable, "A Geoplanetical main process is running.");
  } catch (error) {
    const result = error as { code?: number; stdout?: string; stderr?: string; signal?: string };
    if (result.code === 1 && result.stdout === "" && result.stderr === "" && !result.signal) return;
    return refusal("game-state-unknown", executable, detail(error));
  }
}
