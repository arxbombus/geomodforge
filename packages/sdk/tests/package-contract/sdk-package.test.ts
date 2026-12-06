import { sdkVersion } from "@geoplanetical-modkit/sdk";
import { expect, test } from "vitest";
import { version } from "../../package.json";

test("the compiled SDK package exports the manifest version", () => {
  expect(sdkVersion).toBe(version);
});
