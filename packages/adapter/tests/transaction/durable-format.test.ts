import { copyFile, lstat, mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "vitest";
import { hash, replaceToken } from "./fixtures/durable-format-bytes.ts";
import { chmod, type specimen, withSpecimen } from "./fixtures/durable-format-io.ts";

function exact(actual: Buffer, expected: Buffer, label: string) {
  const mismatch = actual.findIndex((byte, index) => byte !== expected[index]);
  const offset = mismatch < 0 ? Math.min(actual.length, expected.length) : mismatch;
  expect(
    actual.equals(expected),
    `${label}: byte ${offset}, actual ${actual[offset]}, expected ${expected[offset]}, lengths ${actual.length}/${expected.length}`,
  ).toBe(true);
}

async function absent(path: string) {
  await expect(lstat(path)).rejects.toMatchObject({ code: "ENOENT" });
}

async function assertLeaves(image: specimen, installed: "old" | "new") {
  for (const row of image.rows) {
    exact(await readFile(row.target), installed === "new" ? row.next : row.original, row.role);
    exact(await readFile(row.backup), row.original, row.backupPath);
    if (row.old.mode !== undefined) {
      expect((await stat(row.target)).mode & 0o7777).toBe(row[installed].mode);
      expect((await stat(row.backup)).mode & 0o7777).toBe(row.old.mode);
    }
  }
}

async function assertInventory(image: specimen, ...records: string[]) {
  expect((await readdir(image.directory)).sort()).toEqual(
    [...image.rows.map(({ backupPath }) => backupPath.split("/").at(-1)), ...records].sort(),
  );
  expect(
    await readdir(image.lockDirectory).catch((error) => {
      if (error.code === "ENOENT") return [];
      throw error;
    }),
  ).toEqual([]);
  for (const [name, path] of [
    ["journal.json", image.journalPath],
    ["receipt.json", image.receiptPath],
    ["recovered-journal.json", image.archivePath],
  ] as const) {
    if (!records.includes(name)) await absent(path);
  }
  expect(await readFile(image.sentinel, "utf8")).toBe("survives");
}

function assertPublicationTrace(image: specimen, stop?: "open" | "rename") {
  const temp = `${image.receiptPath}.tmp`;
  const publication = [...image.rows].reverse().map(({ stage, target }) => ({
    mutation: ["rename", stage, target],
    native: target,
  }));
  publication.push(
    { mutation: ["open", temp, "wx"], native: image.directory },
    { mutation: ["rename", temp, image.receiptPath], native: temp },
  );
  const stopIndex =
    stop === "open" ? publication.length - 2 : stop === "rename" ? publication.length - 1 : -1;
  const samples = image.trace.flatMap((entry, index) => (entry[0] === "sample" ? [index] : []));
  expect(samples.map((index) => image.trace[index]?.[1])).toEqual(
    Array.from(
      { length: stopIndex < 0 ? publication.length + 2 : stopIndex + 3 },
      (_, index) => index + 1,
    ),
  );
  const observed: unknown[][] = [
    ["sample", 1],
    ["sample", 2],
  ];
  for (const [index, { mutation, native }] of publication.entries()) {
    const sample = samples[index + 2];
    if (sample === undefined) break;
    const window = image.trace.slice((samples[index + 1] ?? -1) + 1, sample);
    expect(window).toContainEqual(["native realpath", native]);
    if (index === publication.length - 1) {
      expect(window).toContainEqual(["lstat", image.receiptPath]);
      if (image.rows.length === 5) {
        expect(window).toContainEqual([
          "signature verify",
          join(image.gameRoot, "Geoplanetical.app"),
        ]);
      }
    }
    observed.push(["sample", index + 3]);
    if (index === stopIndex) break;
    expect(image.trace[sample + 1]?.slice(0, mutation.length)).toEqual(mutation);
    observed.push(mutation);
  }
  const projected = image.trace.flatMap((entry) => {
    if (entry[0] === "sample") return [entry];
    const event = publication.find(({ mutation }) =>
      mutation.every((value, index) => entry[index] === value),
    );
    return event ? [event.mutation] : [];
  });
  expect(projected).toEqual(observed);
  expect(image.trace.some(([operation, path]) => operation === "unlink" && path === temp)).toBe(
    stop === "rename",
  );
}

async function seed(
  image: specimen,
  journal: Buffer,
  receipt?: Buffer,
  state: "new" | "mixed" = "new",
) {
  await mkdir(image.directory, { mode: 0o700 });
  for (const row of image.rows) {
    await copyFile(row.target, row.backup);
    if (row.old.mode !== undefined) await chmod(row.backup, row.old.mode);
    if (state === "new" || row.role === "executable" || row.role === "worker") {
      await writeFile(row.target, row.next);
    }
  }
  await writeFile(image.journalPath, journal);
  if (receipt) await writeFile(image.receiptPath, receipt);
}

function targetRenames(image: specimen) {
  return image.trace.filter(
    ([operation, , destination]) =>
      operation === "rename" && image.rows.some(({ target }) => destination === target),
  );
}

async function committed(image: specimen, journal: Buffer) {
  const receipt = image.receipt(journal);
  await seed(image, journal, receipt);
  expect(await image.install()).toMatchObject({ status: "already-installed" });
  expect(targetRenames(image)).toEqual([]);
  exact(await readFile(image.journalPath), journal, "active journal");
  exact(await readFile(image.receiptPath), receipt, "active receipt");
  await assertLeaves(image, "new");
  await assertInventory(image, "journal.json", "receipt.json");
}

async function recovered(image: specimen, journal: Buffer, roles: string[]) {
  expect(await image.install()).toMatchObject({ status: "recovered" });
  expect(targetRenames(image).map((entry) => entry[2])).toEqual(
    image.rows.filter(({ role }) => roles.includes(role)).map(({ target }) => target),
  );
  exact(await readFile(image.archivePath), journal, "archive");
  await assertLeaves(image, "old");
  await assertInventory(image, "recovered-journal.json");
}

async function refuse(
  image: specimen,
  diagnostic: { path: string; operation: string; detail?: string },
  cause?: "encoding" | "syntax",
) {
  const entries = await readdir(image.directory);
  const paths = [
    join(image.root, "manifest.acf"),
    ...entries.map((entry) => join(image.directory, entry)),
    ...image.rows.map(({ target }) => target),
  ];
  const snapshot = async () =>
    Promise.all(
      paths.map(async (path) => ({
        bytes: await readFile(path),
        mode: (await stat(path)).mode,
      })),
    );
  const before = await snapshot();
  const result = await image.install();
  expect(result).toMatchObject({ status: "refused", reason: "input-changed", ...diagnostic });
  if (cause) {
    const nested = (result as { cause?: Error }).cause?.cause;
    if (cause === "encoding") {
      expect(nested).toBeInstanceOf(TypeError);
      expect(nested).toMatchObject({ code: "ERR_ENCODING_INVALID_ENCODED_DATA" });
    } else {
      expect(nested).toBeInstanceOf(SyntaxError);
    }
  }
  expect(targetRenames(image)).toEqual([]);
  expect(await snapshot()).toEqual(before);
  await assertInventory(image, "journal.json", "receipt.json");
}

function changedJournal(
  image: specimen,
  edit: (record: ReturnType<typeof parseJournal>) => unknown,
) {
  return Buffer.from(JSON.stringify(edit(parseJournal(image))));
}

function parseJournal(image: specimen) {
  return JSON.parse(image.journal.toString()) as {
    schemaVersion: number;
    transactionId: string;
    gameRoot: { ino: string };
    targets: typeof image.targets;
  };
}

const variants = {
  "property reorder": (image: specimen) =>
    changedJournal(image, ({ transactionId, ...rest }) => ({ transactionId, ...rest })),
  "target row permutation": (image: specimen) =>
    changedJournal(image, (record) => ({
      ...record,
      targets: [...record.targets.slice(1), record.targets[0]],
    })),
  "one ASCII space": (image: specimen) => {
    const spaced = Buffer.concat([Buffer.from("{ "), image.journal.subarray(1)]);
    const parsed = JSON.parse(spaced.toString());
    expect(parsed).toStrictEqual(parseJournal(image));
    expect(hash(spaced)).not.toBe(hash(image.journal));
    exact(Buffer.from(JSON.stringify(parsed)), image.journal, "compact reserialization");
    return spaced;
  },
};

test("encodes replacement JSON string tokens", () => {
  const path = 'ø\\quoted"\u0001';
  const record = replaceToken('{"path":"sentinel"}', "path", "sentinel", path);
  expect(JSON.parse(record)).toEqual({ path });
  expect(record).toBe(String.raw`{"path":"ø\\quoted\"\u0001"}`);
});

for (const platform of ["windows", "macos"] as const) {
  const scenario = (name: string, run: (image: specimen) => Promise<void>) =>
    test(`${platform} ${name}`, () => withSpecimen(platform, run));
  scenario("writes exact HEAD journal and receipt bytes", async (image) => {
    expect(await image.install()).toMatchObject({ status: "installed" });
    assertPublicationTrace(image);
    const journal = await readFile(image.journalPath);
    const receipt = await readFile(image.receiptPath);
    expect(JSON.parse(receipt.toString()).journalSha256, "receipt binding to disk journal").toBe(
      hash(journal),
    );
    exact(journal, image.journal, "journal.json");
    exact(receipt, image.receipt(image.journal), "receipt.json");
    for (const bytes of [journal, receipt]) {
      expect(bytes[0]).toBe(0x7b);
      expect(bytes.at(-1)).toBe(0x7d);
    }
    await assertLeaves(image, "new");
    await assertInventory(image, "journal.json", "receipt.json");
  });
  for (const [action, stop] of [
    ["exclusive open", "open"],
    ["final rename", "rename"],
  ] as const) {
    scenario(`refuses at the receipt sample before ${action}`, async (image) => {
      expect(await image.install(image.rows.length + (stop === "open" ? 3 : 4))).toMatchObject({
        status: "refused",
        reason: "game-running",
        operation: "verify game state before receipt",
      });
      assertPublicationTrace(image, stop);
      exact(await readFile(image.journalPath), image.journal, "prepared journal");
      await assertLeaves(image, "new");
      await assertInventory(image, "journal.json");
      if (stop === "rename")
        await recovered(
          image,
          image.journal,
          image.rows.map(({ role }) => role),
        );
    });
  }
  scenario("reads the original committed journal", (image) => committed(image, image.journal));
  scenario("recovers the original mixed prepared journal", async (image) => {
    await seed(image, image.journal, undefined, "mixed");
    await recovered(image, image.journal, ["executable", "worker"]);
  });
  for (const [name, variant] of Object.entries(variants)) {
    scenario(`reads committed evidence with ${name}`, async (image) => {
      const journal = variant(image);
      expect(journal.equals(image.journal)).toBe(false);
      await committed(image, journal);
    });
    scenario(`archives mixed prepared evidence with ${name}`, async (image) => {
      const journal = variant(image);
      expect(journal.equals(image.journal)).toBe(false);
      await seed(image, journal, undefined, "mixed");
      await recovered(image, journal, ["executable", "worker"]);
    });
  }
  scenario(
    "refuses a receipt bound to compact bytes when the journal contains a space",
    async (image) => {
      const journal = variants["one ASCII space"](image);
      const compactReceipt = image.receipt(image.journal);
      expect(JSON.parse(compactReceipt.toString()).journalSha256).toBe(hash(image.journal));
      expect(JSON.parse(image.receipt(journal).toString()).journalSha256).toBe(hash(journal));
      await seed(image, journal, compactReceipt);
      await refuse(image, {
        path: image.receiptPath,
        operation: "validate transaction record",
        detail: "Receipt does not bind to the active journal.",
      });
    },
  );
  for (const field of ["targetPath", "stagePath", "backupPath"] as const) {
    scenario(`refuses wrong ${field}`, async (image) => {
      const journal = changedJournal(image, (record) => {
        const row = record.targets[0];
        if (!row) throw new Error("Missing first journal row");
        row[field] += "-wrong";
        return record;
      });
      await seed(image, journal, image.receipt(journal));
      await refuse(image, { path: image.journalPath, operation: "validate journal target" });
    });
  }
  for (const extra of [true, false]) {
    scenario(
      `refuses an unexpected ${extra ? "additional" : "substituted"} role`,
      async (image) => {
        const journal = changedJournal(image, (record) => {
          const row = record.targets[0];
          if (!row) throw new Error("Missing first journal row");
          const unexpected = { ...row, role: "unexpected" };
          record.targets.splice(0, extra ? 0 : 1, unexpected);
          return record;
        });
        await seed(image, journal, image.receipt(journal));
        await refuse(image, {
          path: image.journalPath,
          operation: extra ? "validate transaction record" : "validate journal target",
        });
      },
    );
  }
  for (const kind of ["journal", "receipt"] as const) {
    scenario(`refuses a mismatched ${kind} transaction ID`, async (image) => {
      const replace = (bytes: Buffer) =>
        Buffer.from(
          replaceToken(bytes.toString(), "transactionId", image.transactionId, "wrong-id"),
        );
      const journal = kind === "journal" ? replace(image.journal) : image.journal;
      const receipt = image.receipt(journal);
      await seed(image, journal, kind === "receipt" ? replace(receipt) : receipt);
      await refuse(image, {
        path: kind === "journal" ? image.journalPath : image.receiptPath,
        operation: "validate transaction record",
      });
    });
    for (const variant of ["control", "encoding", "syntax"] as const) {
      scenario(
        `${kind} ${variant === "control" ? "accepts the ignored ASCII string" : `refuses invalid ${variant}`}`,
        async (image) => {
          const alter = (bytes: Buffer) => {
            if (variant === "syntax") return bytes.subarray(0, -1);
            const probe = Buffer.concat([
              bytes.subarray(0, -1),
              Buffer.from(',"s01EncodingProbe":"A"}'),
            ]);
            if (variant === "encoding") {
              probe[probe.length - 3] = 0xff;
              const { s01EncodingProbe, ...checked } = JSON.parse(probe.toString());
              expect(s01EncodingProbe).toBe("�");
              expect(checked).toEqual(JSON.parse(bytes.toString()));
            }
            return probe;
          };
          const journal = kind === "journal" ? alter(image.journal) : image.journal;
          const receipt = image.receipt(journal);
          await seed(image, journal, kind === "receipt" ? alter(receipt) : receipt);
          if (variant === "control") {
            expect(await image.install()).toMatchObject({ status: "already-installed" });
            await assertInventory(image, "journal.json", "receipt.json");
          } else {
            await refuse(
              image,
              {
                path: kind === "journal" ? image.journalPath : image.receiptPath,
                operation: "validate transaction record",
                detail: "Malformed transaction record.",
              },
              variant,
            );
          }
        },
      );
    }
  }
  scenario("refuses a mismatched root inode", async (image) => {
    const journal = changedJournal(image, (record) => {
      record.gameRoot.ino = String(BigInt(record.gameRoot.ino) + 1n);
      return record;
    });
    await seed(image, journal, image.receipt(journal));
    await refuse(image, { path: image.journalPath, operation: "validate transaction record" });
  });
  scenario("refuses committed mixed targets", async (image) => {
    await seed(image, image.journal, image.receipt(image.journal), "mixed");
    const unchanged = image.rows.find(
      ({ role }) => role === (platform === "macos" ? "seal" : "asar"),
    );
    if (!unchanged) throw new Error("Missing unchanged role");
    await refuse(image, { path: unchanged.target, operation: "classify target fingerprint" });
  });
}

for (const member of ["target", "backup"] as const) {
  test(`macos refuses executable ${member} mode drift`, () =>
    withSpecimen("macos", async (image) => {
      await seed(image, image.journal, image.receipt(image.journal));
      const executable = image.rows[0];
      if (!executable) throw new Error("Missing executable");
      const path = executable[member];
      const before = await stat(path, { bigint: true });
      const digest = hash(await readFile(path));
      expect(before.mode & 0o7777n).toBe(0o751n);
      await chmod(path, 0o700);
      const after = await stat(path, { bigint: true });
      expect(after.mode & 0o7777n).toBe(0o700n);
      expect([after.dev, after.ino]).toEqual([before.dev, before.ino]);
      expect(hash(await readFile(path))).toBe(digest);
      await refuse(image, {
        path,
        operation: member === "target" ? "classify target fingerprint" : "verify file digest",
      });
    }));
}
