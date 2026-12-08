import { basename, dirname, join } from "node:path";
import {
  type diagnostic,
  diagnosticStage,
  evidenceKind,
  installerDiagnostic,
  macRolePaths,
  pristineRole,
  releaseRoleOrder,
  resultKind,
} from "@geomodforge/contracts";
import {
  FileFailure,
  failureDiagnostic,
  InspectionFailure,
  ReportedFailure,
} from "../model/errors.js";
import {
  backupState,
  gameState,
  targetClass,
  type targetInput,
  transactionPhase,
} from "../model/observation.js";
import { authorizeSpecimen } from "../platform/files/paths.js";
import { digest, observeFile, snapshot, verifySnapshot } from "../platform/files/snapshot.js";
import { checkWritable, syncDirectory } from "../platform/files/writable.js";
import { selectPlatform } from "../platform/select.js";
import { buildStage } from "../staging/build-stage.js";
import { decodeImage } from "../staging/image.js";
import { eligible, mutation } from "../target/classify.js";
import { publish, recover, withLock } from "../transaction/mutate.js";
import { artifactNames, observeRecords } from "../transaction/records.js";
import { inspect } from "./status.js";

type installInput = targetInput & { imagePath: string };
type operation = mutation;

export function install(input: installInput) {
  return mutate(mutation.install, input, input.imagePath);
}

export function restore(input: targetInput) {
  return mutate(mutation.restore, input);
}

async function readBytes(path: string, limit: number) {
  return (
    await observeFile(path, async (file, size) => {
      if (size > limit) throw new Error(`Input exceeds size limit: ${path}`);
      return file.readFile();
    })
  ).value;
}

export function mutationDiagnostic(
  error: unknown,
  path: string,
  operation: operation,
  initial: boolean,
): diagnostic {
  const converted = failureDiagnostic(error, {
    path,
    initial,
    fallback: installerDiagnostic.mutation,
    stage: diagnosticStage.install,
  });
  return {
    ...converted,
    evidence: [...(converted.evidence ?? []), { kind: evidenceKind.operation, name: operation }],
  };
}

async function mutate(operation: operation, input: targetInput, imagePath?: string) {
  let path = imagePath ?? input.bundlePath;
  let initial = true;
  let scope: Parameters<typeof observeRecords>[0] | undefined;
  try {
    const platform = selectPlatform();
    if (!platform)
      throw new InspectionFailure(
        installerDiagnostic.unsupported,
        "The installer requires Apple Silicon macOS.",
      );
    const image =
      imagePath === undefined
        ? undefined
        : decodeImage(
            JSON.parse(
              new TextDecoder("utf-8", { fatal: true }).decode(
                await readBytes(imagePath, 32 * 1024 * 1024),
              ),
            ),
          );
    if (operation === mutation.install && !image) throw new Error("An explicit image is required.");
    path = input.bundlePath;
    const authorize = async (bundle: string, manifest: string) => {
      if (
        !(await authorizeSpecimen(
          bundle,
          manifest,
          platform.layout.bundle,
          platform.layout.manifest,
          Object.values(macRolePaths),
        ))
      )
        throw new Error("The bundle is outside an independent authorized specimen run.");
    };
    const stopped = async (bundle: string) => {
      const state = await platform.inspectGameState(join(bundle, macRolePaths.executable));
      if ("cause" in state)
        throw new FileFailure(
          state.executable,
          new InspectionFailure(
            installerDiagnostic.process,
            state.cause instanceof Error ? state.cause.message : String(state.cause),
            [],
            state.cause,
          ),
        );
      if (state.state !== gameState.stopped) throw new Error("The game must be stopped.");
    };
    async function select() {
      if (!platform) throw new Error("Missing installer platform.");
      const chosen = await inspect(input, platform);
      const { report, record, roles, bundle, manifest } = chosen;
      const refusal =
        chosen.recordFailure ??
        report.diagnostics.find(({ code }) => code === installerDiagnostic.process);
      if (refusal) throw new ReportedFailure(refusal);
      if (report.value.gameState !== gameState.stopped)
        throw new Error("The game must be confirmed stopped.");
      await authorize(bundle, manifest);
      if (
        chosen.signatureFailure &&
        !(
          platform.isInvalidSignature(chosen.signatureFailure) &&
          record.prepared &&
          (!record.committed || chosen.marker)
        )
      )
        throw chosen.signatureFailure;
      if (
        !eligible(
          operation,
          report.value.classification,
          record,
          roles,
          report.value.backups === backupState.valid,
        )
      ) {
        const evidence = report.diagnostics[0];
        if (evidence) throw new ReportedFailure(evidence);
        throw new Error(
          `Cannot ${operation} a ${report.value.classification} target in phase ${report.value.phase}.`,
        );
      }
      return chosen;
    }
    const first = await select();
    await platform.inspectBundleSpace(first.bundle);
    initial = false;
    await withLock(first.root, async () => {
      let chosen = await select();
      if (chosen.rootInfo.ino !== first.rootInfo.ino || chosen.rootInfo.dev !== first.rootInfo.dev)
        throw new Error("Transaction root changed before lock acquisition.");
      const { root, bundle, manifest, rootInfo } = chosen;
      scope = {
        gameRoot: { path: root, dev: String(rootInfo.dev), ino: String(rootInfo.ino) },
        bundleName: basename(bundle),
      };
      const parents = releaseRoleOrder.map((role) => dirname(join(bundle, macRolePaths[role])));
      const parentIdentities = new Map(
        await Promise.all(
          [...new Set([root, bundle, ...parents])].map(
            async (path) => [path, await snapshot(path, true)] as const,
          ),
        ),
      );
      const bytes = [...chosen.roles.values()].reduce(
        (total, { sizeBytes }) => total + BigInt(sizeBytes),
        0n,
      );
      const bundleSpace = await platform.inspectBundleSpace(bundle);
      const requireSpace = image ? bundleSpace + 3n * bytes : bytes;
      await checkWritable(root, parents, requireSpace);
      const protectedInputs = new Set<string>();
      const inspectRole = async (path: string) => {
        const previous = chosen.checked.get(path);
        if (previous) await verifySnapshot(path, previous);
        const observed = await observeFile(path, digest);
        if (observed.snapshot.nlink !== 1n || observed.snapshot.dev !== rootInfo.dev)
          throw new Error(`Shared or foreign role: ${path}.`);
        chosen.checked.set(path, observed.snapshot);
        return { ...observed.value, mode: observed.mode };
      };
      const verifyInput = async (path: string) => {
        const before = chosen.checked.get(path);
        if (!before) throw new Error(`Unverified transaction input: ${path}`);
        await verifySnapshot(path, before);
      };
      const verification = {
        syncDirectory,
        protect: (path: string) => {
          protectedInputs.add(path);
        },
        inspect: inspectRole,
        verifyInput,
        renamed: async (path: string, source: string) => {
          const expected = chosen.checked.get(source);
          const actual = await snapshot(path);
          if (
            !expected ||
            actual.dev !== expected.dev ||
            actual.ino !== expected.ino ||
            actual.size !== expected.size ||
            actual.mtimeNs !== expected.mtimeNs ||
            actual.mode !== expected.mode
          )
            throw new Error(`Replacement identity changed: ${path}.`);
          chosen.checked.set(path, actual);
        },
        verifySignature: () => platform.checkCodeSignature(bundle),
        beforeRename: async () => {
          await stopped(bundle);
          await authorize(bundle, manifest);
          for (const [path, identity] of parentIdentities) {
            const current = await snapshot(path, true);
            if (identity.dev !== current.dev || identity.ino !== current.ino)
              throw new Error(`Target parent was replaced: ${path}.`);
          }
          for (const path of chosen.checked.keys()) {
            // Staged files are checked separately immediately before consumption.
            if (
              protectedInputs.has(path) ||
              path === manifest ||
              path.startsWith(`${bundle}/`) ||
              chosen.record.members.some((member) => join(root, member.backupPath) === path)
            )
              await verifyInput(path);
          }
        },
      };
      if (chosen.record.activeDirectory) {
        await chosen.record.verify();
        const record = chosen.record;
        await recover(
          root,
          chosen.record.activeDirectory,
          record.members,
          chosen.roles,
          record.committed,
          record.restoring,
          record.journalHash,
          record.receiptHash,
          verification,
        );
        if (!image) return;
        protectedInputs.clear();
        chosen = await select();
      }
      if (!image || chosen.report.value.classification !== targetClass.pristine)
        throw new Error("Expected a verified pristine bundle before staging.");
      await publish(
        scope,
        chosen.roles,
        image.identity.runtimeVersion,
        async (directory) => {
          const selected = (role: typeof pristineRole.asar | typeof pristineRole.worker) => {
            const path = join(bundle, macRolePaths[role]);
            const value = chosen.checked.get(path);
            if (!value) throw new Error(`Missing stage input snapshot: ${path}`);
            return { ...value, path };
          };
          const stage = await buildStage(
            image,
            bundle,
            directory,
            {
              asar: selected(pristineRole.asar),
              worker: selected(pristineRole.worker),
            },
            readBytes,
          );
          const signed = await platform.signStage(
            bundle,
            directory,
            stage,
            {
              executable: join(directory, artifactNames.executable[0]),
              plist: join(directory, artifactNames.plist[0]),
              seal: join(directory, artifactNames.seal[0]),
            },
            async (path) => {
              const { value, mode } = await observeFile(path, digest);
              return { ...value, mode };
            },
          );
          return { header: stage.header, fingerprints: signed };
        },
        verification,
      );
    });
    return { kind: resultKind.ok, value: { operation }, diagnostics: [] } as const;
  } catch (error) {
    const diagnostic = mutationDiagnostic(error, path, operation, initial);
    if (!scope) return { kind: resultKind.refused, diagnostic } as const;
    const record = await observeRecords(scope).catch(() => undefined);
    const phase = record?.committed
      ? transactionPhase.committed
      : record?.restoring
        ? transactionPhase.restoring
        : record?.prepared
          ? transactionPhase.prepared
          : record?.recovered
            ? transactionPhase.recovered
            : record
              ? transactionPhase.absent
              : null;
    return {
      kind: resultKind.refused,
      diagnostic: {
        ...diagnostic,
        evidence: [
          ...(diagnostic.evidence ?? []),
          {
            kind: evidenceKind.comparison,
            subject: "transaction phase",
            expected: null,
            observed: phase,
          },
        ],
      },
    } as const;
  }
}
