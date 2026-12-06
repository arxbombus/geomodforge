import { expect, test } from "vitest";
import { version } from "../package.json";
import { sdkVersion } from "../src/index.js";

test("the SDK source exports the manifest version", () => {
  expect(sdkVersion).toBe(version);
});
