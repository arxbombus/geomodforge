import { createHash } from "node:crypto";
import { open, readFile, stat } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import { readAsar, readRange } from "@geomodforge/asar-source";
import {
  availabilityKind,
  bindingOperation,
  capabilityId,
  createBindingKey,
  macRolePaths,
  pristineRole,
  type releaseGuard,
  type releaseImage,
  releaseRoleOrder,
} from "@geomodforge/contracts";
import { expect, test } from "vitest";
import { fixtureLayout, masterName, rejectBackup } from "../qualification/paths.ts";
import { decodeVerified } from "../qualification/selection.ts";

const {
  FIXTURES_ROOT: fixtures,
  SELECTION: selection,
  GEOMODFORGE_RELEASE_REAL_IMAGE: image,
} = process.env;
const digest = (bytes: Buffer | string) => createHash("sha256").update(bytes).digest("hex");

test.skipIf(!fixtures || !selection || !image)(
  "real image guards and helpers match the selected specimen",
  async () => {
    if (!fixtures || !selection || !image) throw new Error("missing real-image inputs");
    rejectBackup(fixtures, "fixtures");
    rejectBackup(selection, "command");
    const root = resolve(fixtures);
    const selected = JSON.parse(await readFile(selection, "utf8"));
    decodeVerified(selected, "pristine");
    const layout = await fixtureLayout(join(root, masterName), "pristine");
    expect(selected.pristine.gameRoot).toBe(relative(root, layout.gameRoot));
    expect(selected.pristine.manifestPath).toBe(relative(root, layout.manifestPath));
    const content = await readFile(image, "utf8");
    const payload: releaseImage = JSON.parse(content);
    expect(payload.identity.bindings).toEqual(createBindingKey());
    expect(payload.capabilities[capabilityId.treasury]).toBe(availabilityKind.available);
    expect(payload.roles.map(({ role }) => role)).toEqual(releaseRoleOrder);
    const { payloadRevision } = payload.identity;
    expect(digest(content.trimEnd().replace(`"payloadRevision":"${payloadRevision}",`, ""))).toBe(
      payloadRevision,
    );
    const asar = payload.roles.find((row) => row.role === pristineRole.asar);
    const worker = payload.roles.find((row) => row.role === pristineRole.worker);
    if (!asar || !worker) throw new Error("missing image roles");
    const guardSets = [...asar.members.map(({ guards }) => guards), worker.guards];
    const guards = guardSets.flat();
    expect(guards.filter(({ operation }) => operation === bindingOperation.verify)).toHaveLength(
      20,
    );
    expect(guards.filter(({ operation }) => operation !== bindingOperation.verify)).toHaveLength(
      23,
    );
    const verify = (bytes: Buffer, records: readonly releaseGuard[]) => {
      for (const guard of records)
        expect(bytes.subarray(guard.startByte, guard.endByte).toString("base64"), guard.id).toBe(
          guard.expectedBytes,
        );
    };
    const asarFile = await open(join(layout.bundle, macRolePaths.asar), "r");
    try {
      const archive = await readAsar(asarFile, (await asarFile.stat()).size);
      expect(archive.headerDigest).toBe(asar.headerSha256);
      for (const { member, guards: records } of asar.members)
        verify(await archive.readPacked(member, 128 * 1024 * 1024), records);
    } finally {
      await asarFile.close();
    }
    const loose = await open(join(layout.bundle, macRolePaths.worker), "r");
    try {
      verify(await readRange(loose, 0, (await loose.stat()).size), worker.guards);
    } finally {
      await loose.close();
    }
    expect(payload.helpers).toHaveLength(4);
    for (const { path, fingerprint } of payload.helpers) {
      const helper = join(layout.bundle, path);
      expect((await stat(helper)).size).toBe(fingerprint.sizeBytes);
      expect(digest(await readFile(helper))).toBe(fingerprint.sha256);
    }
  },
);
