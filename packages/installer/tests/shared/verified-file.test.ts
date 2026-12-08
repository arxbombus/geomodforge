import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test, vi } from "vitest";
import { InputChanged } from "../../src/model/errors.js";
import { observeFile } from "../../src/platform/files/snapshot.js";

const fault = vi.hoisted(() => ({ close: false }));
vi.mock("node:fs/promises", async (load) => {
  const fs = await load<typeof import("node:fs/promises")>();
  return {
    ...fs,
    open: async (...args: Parameters<typeof fs.open>) => {
      const file = await fs.open(...args);
      if (fault.close) {
        file[Symbol.asyncDispose] = async () => {
          await file.close();
          throw new Error("Close failed.");
        };
      }
      return file;
    },
  };
});

let root: string | undefined;
afterEach(async () => {
  fault.close = false;
  if (root) await rm(root, { recursive: true, force: true });
  root = undefined;
});

async function selected() {
  root = await mkdtemp(join(await realpath(tmpdir()), "geomodforge-verified-file-"));
  const path = join(root, "explicit-input");
  await writeFile(path, "initial bytes");
  return path;
}

test("refuses initial absence and disappearance after binding to a real open file", async () => {
  const path = await selected();
  const inspect = vi.fn(async (file) => {
    await rm(path);
    return file.readFile();
  });
  await expect(observeFile(path, inspect)).rejects.toBeInstanceOf(InputChanged);
  expect(inspect).toHaveBeenCalledOnce();
  await expect(observeFile(path, inspect)).rejects.toMatchObject({ code: "ENOENT", path });
  expect(inspect).toHaveBeenCalledOnce();
});

test("a lone verified-file close error stops a successful inspection", async () => {
  const path = await selected();
  fault.close = true;
  await expect(observeFile(path, (file) => file.readFile())).rejects.toThrow("Close failed.");
});

test("preserves the primary failure when closing the checked handle fails too", async () => {
  const path = await selected();
  fault.close = true;
  await expect(
    observeFile(path, async () => {
      throw new Error("Verified read failed.");
    }),
  ).rejects.toMatchObject({
    error: { message: "Close failed." },
    suppressed: { message: "Verified read failed." },
  });
});
