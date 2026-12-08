import { readAsar } from "@geoplanetical-modkit/asar-source";
import { expect, test } from "vitest";
import { frame, memory } from "../miniature.ts";

test("reads a packed member through the built named root", async () => {
  const header = frame(Buffer.from('{"files":{"hello":{"size":2,"offset":"0"}}}'));
  const bytes = Buffer.concat([header, Buffer.from("hi")]);
  const archive = await readAsar(memory(bytes).file, bytes.length);
  expect(await archive.readPacked("hello", 2)).toEqual(Buffer.from("hi"));
});
