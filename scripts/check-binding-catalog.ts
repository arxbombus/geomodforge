import { matchBindings } from "../packages/adapter/src/release/binding-catalog.ts";
import { readBindingSources } from "../packages/adapter/src/release/binding-sources.ts";
import { supportedRelease } from "../packages/adapter/src/release/release-profile.ts";

try {
  const [option, gameRoot, ...extra] = process.argv.slice(2);
  if (option !== "--game-root" || !gameRoot || extra.length) {
    throw new Error("Usage: check-binding-catalog.ts --game-root <path>");
  }

  const result = matchBindings(await readBindingSources(gameRoot, supportedRelease));
  if (result.ok) {
    for (const { name } of result.inventory) console.log(`${name}: 1`);
  } else {
    for (const { name, expected, actual } of result.failures) {
      console.error(`${name} expected ${expected} match, found ${actual}`);
    }
    process.exitCode = 1;
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
