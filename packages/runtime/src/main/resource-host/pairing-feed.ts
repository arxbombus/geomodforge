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
    const directory = files.join(profile, "geomodforge-pairings", invitation.id);
    files.createDirectory(directory);
    try {
      files.writeText(files.join(directory, "invitation.json"), JSON.stringify(invitation));
      const close = files.watch(directory, (name) => {
        if (name !== "current.json") return;
        void publish(async () => {
          const revision: unknown = JSON.parse(
            files.readText(files.join(directory, "current.json")),
          ).revision;
          if (typeof revision !== "number" || !Number.isSafeInteger(revision) || revision <= 0)
            throw new Error("Invalid generation revision");
          const root = files.join(directory, `generation-${revision}`);
          const metadata = JSON.parse(await files.readMetadata(root, "snapshot.json"));
          if (metadata.revision !== revision || typeof metadata.style !== "boolean")
            throw new Error("Invalid generation metadata");
          const roles = new Map<Parameters<roleBytes["get"]>[0], Uint8Array>();
          roles.set("renderer-entry", await files.readRole(root, "ui.js"));
          if (metadata.style) roles.set("renderer-style", await files.readRole(root, "styles.css"));
          return {
            id: metadata.id,
            scope: metadata.scope,
            baseline: metadata.baseline,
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
