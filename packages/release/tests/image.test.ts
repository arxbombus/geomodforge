import { createHash } from "node:crypto";
import {
  bindingOperation,
  bindingSide,
  bindingSlot,
  createBindingKey,
  macHeader,
  macMember,
  pristineRole,
  type releaseGuard,
  type releaseImage,
  resultKind,
} from "@geomodforge/contracts";
import { expect, test } from "vitest";
import { composeReleaseImage } from "../src/index.js";
import { inputFixture } from "./fixtures/artifacts.js";

function image(input: Parameters<typeof composeReleaseImage>[0]) {
  const result = composeReleaseImage(input);
  if (result.kind !== resultKind.ok) throw new Error(result.diagnostic.code);
  const content = Buffer.from(result.value).toString();
  return { content, decoded: JSON.parse(content) as releaseImage };
}

function apply(original: Buffer, guards: readonly releaseGuard[]) {
  for (const guard of guards) {
    if (
      !original
        .subarray(guard.startByte, guard.endByte)
        .equals(Buffer.from(guard.expectedBytes, "base64"))
    )
      throw new Error("original differs");
  }
  let current = 0;
  const slices = [];
  for (const guard of guards) {
    if (guard.operation === bindingOperation.verify) continue;
    const start =
      guard.operation === bindingOperation.insert && guard.side === bindingSide.after
        ? guard.endByte
        : guard.startByte;
    slices.push(original.subarray(current, start), Buffer.from(guard.replacementBytes, "base64"));
    current = guard.operation === bindingOperation.replace ? guard.endByte : start;
  }
  return Buffer.concat([...slices, original.subarray(current)]);
}

test.each([
  [false, 14, 1],
  [true, 26, 19],
] as const)(
  "composes repeatable role inventory with treasury enabled=%s",
  (enabled, writes, verifies) => {
    const input = inputFixture(enabled);
    const { decoded, content } = image(input);
    expect(decoded.identity.bindings).toEqual(createBindingKey());
    expect(decoded.roles.map(({ role }) => role)).toEqual([
      pristineRole.asar,
      pristineRole.worker,
      pristineRole.executable,
      pristineRole.plist,
      pristineRole.seal,
    ]);
    const asar = decoded.roles.find((row) => row.role === pristineRole.asar);
    const worker = decoded.roles.find((row) => row.role === pristineRole.worker);
    expect(asar?.headerSha256).toBe(macHeader);
    expect(asar?.members.map(({ member }) => member)).toEqual(
      [
        macMember.main,
        macMember.preload,
        macMember.protocol,
        macMember.page,
        macMember.renderer,
        macMember.registry,
        ...(enabled ? [macMember.scanner] : []),
      ].sort(),
    );
    const guards = [
      ...(asar?.members.flatMap(({ guards }) => guards) ?? []),
      ...(worker?.guards ?? []),
    ];
    expect(guards.filter((guard) => guard.operation !== bindingOperation.verify)).toHaveLength(
      writes,
    );
    expect(guards.filter((guard) => guard.operation === bindingOperation.verify)).toHaveLength(
      verifies,
    );
    expect(decoded.helpers).toEqual(input.optional.unpackedEvidence);
    expect(content.endsWith("\n")).toBe(true);
    const { payloadRevision } = decoded.identity;
    expect(
      createHash("sha256")
        .update(content.trimEnd().replace(`"payloadRevision":"${payloadRevision}",`, ""))
        .digest("hex"),
    ).toBe(payloadRevision);
    const { boot, key, capabilities } = input.pack;
    expect(
      image({ ...input, pack: { capabilities, key, boot }, realms: [...input.realms].reverse() })
        .content,
    ).toBe(content);
    const main = input.realms.find((record) => record.snippets[bindingSlot.mainGameWindow]);
    if (!main) throw new Error("missing fixture main");
    main.snippets[bindingSlot.mainGameWindow] = "?";
    expect(image(input).decoded.identity.payloadRevision).not.toBe(payloadRevision);
  },
);

test("applies byte offsets after a multibyte prefix and verifies the original", () => {
  const input = inputFixture();
  const starts = new Map([
    [bindingSlot.mainScheme, 2],
    [bindingSlot.mainDiagnosticProfile, 4],
    [bindingSlot.mainGameWindow, 3],
    [bindingSlot.mainModSnapshot, 3],
  ]);
  for (const hook of input.pack.boot.hooks) {
    const start = starts.get(hook.id as typeof bindingSlot.mainScheme);
    if (start !== undefined) {
      hook.startByte = start;
      hook.endByte = start + 1;
    }
  }
  input.stamp();
  const asar = image(input).decoded.roles.find((row) => row.role === pristineRole.asar);
  const guards = asar?.members.find(({ member }) => member === macMember.main)?.guards ?? [];
  expect(apply(Buffer.from("éxxx"), guards)).toEqual(Buffer.from("éx!!!x"));
  expect(() => apply(Buffer.from("éyxz"), guards)).toThrow("original differs");
  const registry = asar?.members.find(({ member }) => member === macMember.registry)?.guards ?? [];
  const prefix = `é${"x".repeat(100)}`;
  const end = registry[0]?.endByte ?? 0;
  expect(apply(Buffer.from(prefix), registry)).toEqual(
    Buffer.concat([
      Buffer.from(prefix).subarray(0, end),
      Buffer.from("!"),
      Buffer.from(prefix).subarray(end),
    ]),
  );
});
