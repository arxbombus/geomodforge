import { detail, errorCode, refusal } from "../../transaction/installer-lock.ts";

export const appManagementHint =
  "If macOS blocks the rerun, grant App Management in System Settings → Privacy & Security to the app running the CLI (such as Terminal or iTerm), then rerun install.";

export function appManagementRefusal(path: string, error: unknown) {
  if (errorCode(error) !== "EPERM") return;
  return refusal(
    "app-management-required",
    path,
    `macOS denied a write inside the Steam app bundle. ${appManagementHint} (${detail(error)})`,
  );
}
