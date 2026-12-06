import { execFile } from "node:child_process";
import { basename, win32 } from "node:path";
import { promisify } from "node:util";
import { detail, pathKey, realpath, refusal } from "./installer-lock.ts";

const run = promisify(execFile);

export async function inspectGameState(executable: string) {
  const name = basename(executable);
  try {
    if (!/^[\w .-]+\.exe$/i.test(name)) throw new Error("Invalid executable name.");
    const shell = win32.join(
      process.env.SystemRoot ?? "C:\\Windows",
      "System32",
      "WindowsPowerShell",
      "v1.0",
      "powershell.exe",
    );
    const { stdout } = await run(
      shell,
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        "$ErrorActionPreference = 'Stop'; " +
          "[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false); " +
          "$paths = @(Get-CimInstance Win32_Process -Filter \"Name = '" +
          name +
          "'\" -ErrorAction Stop | ForEach-Object { $_.ExecutablePath }); " +
          "ConvertTo-Json -InputObject $paths -Compress",
      ],
      { timeout: 15_000, windowsHide: true },
    );
    const paths: unknown = JSON.parse(stdout);
    if (!Array.isArray(paths)) throw new Error("Expected an array of process paths.");
    let unknown = false;
    for (const path of paths) {
      try {
        if (typeof path !== "string" || !win32.isAbsolute(path)) throw new Error();
        if (pathKey(await realpath(path)) === pathKey(executable)) {
          return refusal("game-running", executable, "The target game is running.");
        }
      } catch {
        unknown = true;
      }
    }
    if (unknown) throw new Error("A matching process could not be attributed to an executable.");
  } catch (error) {
    return refusal("game-state-unknown", executable, detail(error));
  }
}
