import { expect, test } from "vitest";
import metadata from "../package.json" with { type: "json" };

const { version } = metadata;

import { sdkVersion } from "../src/index.js";

test("the SDK source exports the manifest version", () => {
  expect(sdkVersion).toBe(version);
});
