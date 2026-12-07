import { sdkVersion } from "@geoplanetical-modkit/sdk";
import { expect, test } from "vitest";
import metadata from "../../package.json" with { type: "json" };

const { version } = metadata;

test("the compiled SDK package exports the manifest version", () => {
  expect(sdkVersion).toBe(version);
});
