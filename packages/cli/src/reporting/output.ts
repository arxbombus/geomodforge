import { resultKind } from "@geomodforge/contracts";
import { Ansis } from "ansis";

export function usage(message: string) {
  const color = new Ansis(process.stderr.isTTY ? undefined : 0);
  process.stderr.write(`${color.red("Error")} [usage] ${message}. Run geomodforge --help.\n`);
  return 2;
}

export function report(result: { kind: (typeof resultKind)[keyof typeof resultKind] }) {
  console.log(JSON.stringify(result, null, 2));
  return result.kind === resultKind.ok ? 0 : 1;
}
