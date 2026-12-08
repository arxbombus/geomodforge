import { basename, dirname, join } from "node:path";
import {
  diagnosticSeverity,
  diagnosticStage,
  evidenceKind,
  installerDiagnostic,
  installerTargetClass,
  macBuild,
  macHeader,
  macRolePaths,
  pristineRole,
  releaseRoleOrder,
  resultKind,
} from "@geomodforge/contracts";
import { comparison, FileFailure, failureDiagnostic } from "../model/errors.js";
import {
  backupState,
  type observedRole,
  type targetInput,
  transactionPhase,
} from "../model/observation.js";
import { observeWorker } from "../platform/files/marker.js";
import { specimenLayout } from "../platform/files/paths.js";
import {
  canonicalPath,
  digest,
  observeFile,
  snapshot,
  verifySnapshot,
} from "../platform/files/snapshot.js";
import { selectPlatform } from "../platform/select.js";
import { inspectArchive } from "../staging/inspect-archive.js";
import { classify, matches } from "../target/classify.js";
import { observeRecords } from "../transaction/records.js";

export async function status(input: targetInput) {
  const platform = selectPlatform();
  if (!platform) {
    return {
      kind: resultKind.refused,
      diagnostic: failure(
        installerDiagnostic.unsupported,
        "The installer requires Apple Silicon macOS.",
        input.bundlePath,
      ),
    } as const;
  }
  try {
    return (await inspect(input, platform)).report;
  } catch (error) {
    return {
      kind: resultKind.refused,
      diagnostic: inspectionDiagnostic(error, input.bundlePath),
    } as const;
  }
}

export async function inspect(
  input: targetInput,
  platform: NonNullable<ReturnType<typeof selectPlatform>>,
) {
  const bundle = await canonicalPath(input.bundlePath).catch((error: unknown) => {
    throw new FileFailure(input.bundlePath, error);
  });
  const root = dirname(bundle);
  const manifest = await canonicalPath(input.manifestPath).catch((error: unknown) => {
    throw new FileFailure(input.manifestPath, error);
  });
  const { layout } = platform;
  const installParent = dirname(root);
  const steamapps = dirname(installParent);
  const vendor =
    basename(bundle) === layout.bundle &&
    basename(root) === layout.installDirectory &&
    basename(installParent) === layout.steamCommon &&
    basename(steamapps) === "steamapps" &&
    manifest === join(steamapps, layout.manifest);
  if (!vendor && !(await specimenLayout(bundle, manifest, layout.bundle, layout.manifest))) {
    throw new Error("Bundle and manifest are outside an accepted paired layout.");
  }
  const directories = new Map([
    [bundle, await snapshot(bundle, true)],
    [root, await snapshot(root, true)],
  ]);
  const checkedManifest = await observeFile(manifest, (file, size) =>
    platform.verifyManifest(file, size, manifest),
  ).catch((error: unknown) => {
    throw new FileFailure(manifest, error);
  });
  const roles = new Map<pristineRole, observedRole>();
  const checked = new Map([[manifest, checkedManifest.snapshot]]);
  const rootInfo = directories.get(root);
  if (!rootInfo) throw new Error("Missing root snapshot.");
  let recordFailure: ReturnType<typeof inspectionDiagnostic> | undefined;
  const record = await observeRecords({
    gameRoot: { path: root, dev: String(rootInfo.dev), ino: String(rootInfo.ino) },
    bundleName: basename(bundle),
  }).catch((error: unknown) => {
    const diagnostic = inspectionDiagnostic(error, root);
    if (diagnostic.code !== installerDiagnostic.conflict) throw error;
    recordFailure = diagnostic;
    return {
      prepared: false,
      committed: false,
      restoring: false,
      recovered: false,
      members: [],
      verify: async () => {},
      activeDirectory: undefined,
      journalHash: undefined,
      receiptHash: undefined,
    };
  });
  let asarHeaderSha256 = "";
  let marker = false;
  for (const role of releaseRoleOrder) {
    const path = join(bundle, macRolePaths[role]);
    const observed = await observeFile(path, async (file, size) => {
      if (role === pristineRole.executable) await platform.verifyExecutable(file);
      if (role === pristineRole.asar) asarHeaderSha256 = await inspectArchive(file, size);
      if (role === pristineRole.worker) {
        const { marker: recognized, ...worker } = await observeWorker(file, size);
        marker = recognized;
        return worker;
      }
      return digest(file, size);
    }).catch((error: unknown) => {
      throw new FileFailure(path, error, role);
    });
    roles.set(role, { ...observed.value, mode: observed.mode });
    checked.set(path, observed.snapshot);
  }
  const diagnostics: ReturnType<typeof inspectionDiagnostic>[] = [];
  const backups = await inspectBackups(
    root,
    record.prepared ? record.members : [],
    checked,
    diagnostics,
  );
  let signatureFailure: unknown;
  try {
    await platform.checkCodeSignature(bundle);
  } catch (error) {
    signatureFailure = error;
  }
  const state = await platform.inspectGameState(join(bundle, macRolePaths.executable));
  for (const [path, info] of [...directories, ...checked]) await verifySnapshot(path, info);
  await record.verify();
  if (signatureFailure)
    diagnostics.push(inspectionDiagnostic(signatureFailure, bundle, installerDiagnostic.integrity));
  if ("cause" in state)
    diagnostics.push(
      inspectionDiagnostic(state.cause, state.executable, installerDiagnostic.process),
    );
  const classification = recordFailure
    ? installerTargetClass.unknown
    : classify(roles, asarHeaderSha256, !signatureFailure, marker, record);
  if (classification === installerTargetClass.unknown) {
    const diagnostic =
      recordFailure ??
      failure(
        installerDiagnostic.fingerprint,
        "Live roles do not match a recognized state.",
        bundle,
      );
    const compared = {
      ...diagnostic,
      evidence: [
        ...(diagnostic.evidence ?? []),
        ...releaseRoleOrder.flatMap((role) => {
          const live = roles.get(role);
          const original = macBuild.pristine[role];
          const member = record.members.find((entry) => entry.role === role);
          return [
            comparison(`${role} SHA-256`, original.sha256, live?.sha256 ?? null),
            comparison(`${role} bytes`, original.sizeBytes, live?.sizeBytes ?? null),
            ...(member
              ? [
                  comparison(`${role} original mode`, member.old.mode, live?.mode ?? null),
                  comparison(`${role} staged SHA-256`, member.new.sha256, live?.sha256 ?? null),
                ]
              : []),
          ];
        }),
        comparison("ASAR header SHA-256", macHeader, asarHeaderSha256),
      ],
    };
    diagnostics.push(compared);
    if (recordFailure) recordFailure = compared;
  }
  const report = {
    kind: resultKind.ok,
    value: {
      classification,
      phase: record.restoring
        ? transactionPhase.restoring
        : record.committed
          ? transactionPhase.committed
          : record.prepared
            ? transactionPhase.prepared
            : record.recovered
              ? transactionPhase.recovered
              : transactionPhase.absent,
      backups,
      gameState: state.state,
      roles: Object.fromEntries(roles),
      build: macBuild,
      asarHeaderSha256,
    },
    diagnostics,
  } as const;
  return {
    report,
    bundle,
    manifest,
    root,
    rootInfo,
    directories,
    checked,
    record,
    roles,
    signatureFailure,
    recordFailure,
    marker,
  };
}

function inspectionDiagnostic(
  error: unknown,
  path: string,
  fallback: Parameters<typeof failure>[0] = installerDiagnostic.inspection,
) {
  return failureDiagnostic(error, {
    path,
    fallback,
    initial: true,
    stage: diagnosticStage.inspect,
  });
}

function failure(
  code: (typeof installerDiagnostic)[keyof typeof installerDiagnostic],
  message: string,
  path: string,
) {
  return {
    code,
    message,
    severity: diagnosticSeverity.error,
    stage: diagnosticStage.inspect,
    evidence: [{ kind: evidenceKind.file, path }],
  };
}

async function inspectBackups(
  root: string,
  members: Awaited<ReturnType<typeof observeRecords>>["members"],
  checked: Map<string, Awaited<ReturnType<typeof snapshot>>>,
  diagnostics: ReturnType<typeof inspectionDiagnostic>[],
) {
  if (!members.length) return backupState.absent;
  let state: (typeof backupState)[keyof typeof backupState] = backupState.valid;
  for (const member of members) {
    const path = join(root, member.backupPath);
    try {
      const observed = await observeFile(path, digest);
      checked.set(path, observed.snapshot);
      const actual = { ...observed.value, mode: observed.mode };
      if (observed.snapshot.nlink !== 1n || !matches(actual, member.old)) {
        if (state === backupState.valid) state = backupState.invalid;
        diagnostics.push({
          ...failure(
            installerDiagnostic.integrity,
            "Backup fingerprint differs from journal.",
            path,
          ),
          evidence: [
            { kind: evidenceKind.file, path },
            comparison("role", member.role, member.role),
            comparison("SHA-256", member.old.sha256, actual.sha256),
            comparison("size", member.old.sizeBytes, actual.sizeBytes),
            comparison("mode", member.old.mode, actual.mode),
            comparison("link count", 1, Number(observed.snapshot.nlink)),
          ],
        });
      }
    } catch (error) {
      const diagnostic = inspectionDiagnostic(new FileFailure(path, error, member.role), path);
      diagnostics.push(diagnostic);
      if (diagnostic.code === installerDiagnostic.missing) {
        if (state !== backupState.unreadable) state = backupState.invalid;
      } else {
        state = backupState.unreadable;
      }
    }
  }
  return state;
}
