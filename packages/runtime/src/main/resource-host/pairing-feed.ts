import { pairingRecord, rendererRoleRows } from "@geomodforge/contracts";
import type { roleBytes } from "../../shared/launch-record.js";
import type { openFeed } from "./dev-pairing.js";

type files = {
  readText(path: string): string;
  writeText(path: string, text: string): void;
  createDirectory(path: string): void;
  removeDirectory(path: string): void;
  watch(path: string, receive: (name: string | null) => void): () => void;
  join(...paths: string[]): string;
  readMetadata(root: string, name: string): Promise<string>;
  readRole(root: string, name: string): Promise<Uint8Array>;
};

export function pairingFeed(profile: string, files: files): openFeed {
  return (invitation, publish) => {
    const directory = files.join(profile, pairingRecord.directory, invitation.id);
    files.createDirectory(directory);
    try {
      files.writeText(files.join(directory, pairingRecord.invitation), JSON.stringify(invitation));
      const close = files.watch(directory, (name) => {
        if (name !== pairingRecord.current) return;
        void publish(async () => {
          const revision: unknown = JSON.parse(
            files.readText(files.join(directory, pairingRecord.current)),
          )[pairingRecord.fields.revision];
          if (typeof revision !== "number" || !Number.isSafeInteger(revision) || revision <= 0)
            throw new Error("Invalid generation revision");
          const root = files.join(directory, `${pairingRecord.generation}${revision}`);
          const metadata = JSON.parse(await files.readMetadata(root, pairingRecord.snapshot));
          if (
            metadata[pairingRecord.fields.revision] !== revision ||
            typeof metadata[pairingRecord.fields.style] !== "boolean"
          )
            throw new Error("Invalid generation metadata");
          const roles = new Map<Parameters<roleBytes["get"]>[0], Uint8Array>();
          roles.set(
            rendererRoleRows.script.role,
            await files.readRole(root, rendererRoleRows.script.basename),
          );
          if (metadata[pairingRecord.fields.style])
            roles.set(
              rendererRoleRows.style.role,
              await files.readRole(root, rendererRoleRows.style.basename),
            );
          return {
            id: metadata[pairingRecord.fields.id],
            scope: metadata[pairingRecord.fields.scope],
            baseline: metadata[pairingRecord.fields.baseline],
            revision,
            roles,
          };
        });
      });
      return () => {
        try {
          close();
        } finally {
          files.removeDirectory(directory);
        }
      };
    } catch (error) {
      files.removeDirectory(directory);
      throw error;
    }
  };
}
