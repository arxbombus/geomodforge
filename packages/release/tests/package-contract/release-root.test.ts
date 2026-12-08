import { bindingSlot, pristineRole, releaseCode, resultKind } from "@geomodforge/contracts";
import * as release from "@geomodforge/release";
import { expect, test } from "vitest";
import { inputFixture } from "../fixtures/artifacts.js";

test("built root composes an ordered image and refuses a same-key changed pack", () => {
  expect(Object.keys(release)).toEqual(["composeReleaseImage"]);
  const input = inputFixture(true);
  const result = release.composeReleaseImage(input);
  if (result.kind !== resultKind.ok) throw new Error(result.diagnostic.code);
  const image = JSON.parse(Buffer.from(result.value).toString("utf8"));
  expect(image.roles[0].role).toBe(pristineRole.asar);
  expect(image.helpers).toHaveLength(4);
  const guard = input.pack.boot.hooks.find(({ id }) => id === bindingSlot.mainScheme);
  if (!guard) throw new Error("missing fixture hook");
  guard.startByte++;
  guard.endByte++;
  expect(release.composeReleaseImage(input)).toMatchObject({
    kind: resultKind.refused,
    diagnostic: { code: releaseCode.bindingDrift },
  });
});
