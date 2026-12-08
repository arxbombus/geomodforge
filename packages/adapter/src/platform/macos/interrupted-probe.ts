import { readdir } from "node:fs/promises";
import { dirname, join } from "node:path";

// The UUIDv4 name is reserved by the exclusive-create writability probe.
const probeName =
  /^\.geomodforge-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function findInterruptedProbe(members: Iterable<string>) {
  for (const parent of new Set(Array.from(members, (member) => dirname(member)))) {
    const entry = (await readdir(parent)).find((name) => probeName.test(name));
    if (entry) return join(parent, entry);
  }
}
