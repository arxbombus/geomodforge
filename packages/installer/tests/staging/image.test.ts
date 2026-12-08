import { readFile } from "node:fs/promises";
import { bindingOperation, bindingSource, pristineRole } from "@geomodforge/contracts";
import { expect, test } from "vitest";
import { applyGuards } from "../../src/staging/guards.js";
import { decodeImage } from "../../src/staging/image.js";

test.each(["disabled", "enabled"])(
  "decodes the %s frozen release vector and rejects drift",
  async (name) => {
    const bytes = await readFile(new URL(`fixtures/image-${name}.txt`, import.meta.url), "utf8");
    const value = JSON.parse(bytes);
    const image = decodeImage(value);
    expect(image).toEqual(value);
    expect(() => decodeImage({ ...value, roles: [...value.roles].reverse() })).toThrow(
      /fields|role/,
    );
    expect(() =>
      decodeImage({
        ...value,
        identity: { ...value.identity, payloadRevision: "0".repeat(64) },
      }),
    ).toThrow(/revision/);

    const role = image.roles.find((entry) => entry.role === pristineRole.worker);
    if (!role) throw new Error("Missing worker.");
    const original = Buffer.alloc(Math.max(...role.guards.map(({ endByte }) => endByte)) + 5, 32);
    for (const guard of role.guards)
      Buffer.from(guard.expectedBytes, "base64").copy(original, guard.startByte);
    const source = { kind: bindingSource.looseWorker, path: "fixture.js" };
    const expectedLength = role.guards.reduce((size, guard) => {
      if (guard.operation === bindingOperation.verify) return size;
      return (
        size +
        Buffer.from(guard.replacementBytes, "base64").length -
        (guard.operation === bindingOperation.replace ? guard.endByte - guard.startByte : 0)
      );
    }, original.length);
    expect(applyGuards(original, role.guards, source).length).toBe(expectedLength);
    const index = role.guards[0]?.startByte ?? 0;
    original[index] = (original[index] ?? 0) ^ 0xff;
    expect(() => applyGuards(original, role.guards, source)).toThrow(/guard bytes/);
  },
);
