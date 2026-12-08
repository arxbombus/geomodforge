import { createHash } from "node:crypto";
import type { FileHandle } from "node:fs/promises";
import { macBuild } from "@geomodforge/contracts";

const historicalMarker = {
  length: 42,
  sha256: "456428cf6d53f083bc9b0a03759dd34ee468d42913f6d5c7b5615084cb636434",
  separator: 0x0a,
} as const;

export async function observeWorker(file: FileHandle, sizeBytes: number) {
  const hash = createHash("sha256");
  const original = createHash("sha256");
  const suffix = createHash("sha256");
  const pinned = macBuild.pristine.worker;
  const candidate = sizeBytes === pinned.sizeBytes + 1 + historicalMarker.length;
  let offset = 0;
  let separator: number | undefined;
  if (sizeBytes > 0)
    for await (const chunk of file.createReadStream({
      start: 0,
      end: sizeBytes - 1,
      autoClose: false,
      highWaterMark: 1024 * 1024,
    })) {
      hash.update(chunk);
      if (candidate) {
        if (offset < pinned.sizeBytes)
          original.update(chunk.subarray(0, pinned.sizeBytes - offset));
        if (offset <= pinned.sizeBytes && offset + chunk.length > pinned.sizeBytes) {
          separator = chunk[pinned.sizeBytes - offset];
        }
        if (offset + chunk.length > pinned.sizeBytes + 1) {
          suffix.update(chunk.subarray(Math.max(0, pinned.sizeBytes + 1 - offset)));
        }
      }
      offset += chunk.length;
    }
  return {
    sizeBytes,
    sha256: hash.digest("hex"),
    marker:
      candidate &&
      separator === historicalMarker.separator &&
      original.digest("hex") === pinned.sha256 &&
      suffix.digest("hex") === historicalMarker.sha256,
  };
}
