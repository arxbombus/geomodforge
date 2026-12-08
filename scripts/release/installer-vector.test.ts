import { readFile } from "node:fs/promises";
import { resultKind } from "@geomodforge/contracts";
import { composeReleaseImage } from "@geomodforge/release";
import { expect, test } from "vitest";

test.each(["enabled", "disabled"])(
  "the release root reproduces the %s installer vector",
  async (name) => {
    const input = await readFile(
      new URL(`fixtures/installer-image-${name}.json`, import.meta.url),
      "utf8",
    );
    const expected = await readFile(
      new URL(`../../packages/installer/tests/staging/fixtures/image-${name}.txt`, import.meta.url),
    );
    const result = composeReleaseImage(JSON.parse(input));
    expect(result.kind).toBe(resultKind.ok);
    if (result.kind === resultKind.ok) expect(Buffer.from(result.value)).toEqual(expected);
  },
);
