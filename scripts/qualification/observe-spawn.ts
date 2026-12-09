import type { ChildProcess } from "node:child_process";
import { once } from "node:events";

export function observeSpawn(child: ChildProcess) {
  const started = once(child, "spawn");
  const exited = new Promise<void>((resolve) => {
    child.once("exit", () => resolve());
    child.once("close", () => resolve());
  });
  return { started, exited };
}
