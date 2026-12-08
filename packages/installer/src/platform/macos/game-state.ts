import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { gameState } from "../../model/observation.js";

const runPgrep = promisify(execFile);

type probe = (
  file: string,
  args: string[],
  options: { timeout: number; maxBuffer: number },
) => Promise<{ stdout: string; stderr: string }>;

export async function inspectGameState(executable: string, run: probe = runPgrep) {
  try {
    const { stdout, stderr } = await run("/usr/bin/pgrep", ["-x", "Geoplanetical"], {
      timeout: 5_000,
      maxBuffer: 64 * 1024,
    });
    if (stderr || !/^[1-9]\d*(?:\n[1-9]\d*)*\n?$/.test(stdout)) {
      throw Object.assign(new Error("Unexpected pgrep output."), { code: 0, stderr });
    }
    return { state: gameState.running, executable };
  } catch (error) {
    const result = error as { code?: number; stdout?: string; stderr?: string; signal?: string };
    if (result.code === 1 && result.stdout === "" && result.stderr === "" && !result.signal) {
      return { state: gameState.stopped, executable };
    }
    return { state: gameState.unknown, executable, cause: error };
  }
}
