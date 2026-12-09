import { launchCarrier, readRecord, realmId, type realmOutputLabel } from "@geomodforge/contracts";

export function launchEntry(
  value: unknown,
  endpoint: realmOutputLabel,
  log: (tag: string, json: string) => void,
  preload?: unknown,
) {
  const decision = readRecord(value);
  const main = readRecord(decision?.main);
  const key = JSON.stringify(endpoint.key);
  const preloadLabel = readRecord(preload);
  const match =
    main?.realm === realmId.main &&
    JSON.stringify(main.key) === key &&
    (preload === undefined ||
      (preloadLabel?.realm === realmId.preload && JSON.stringify(preloadLabel.key) === key)) &&
    typeof decision?.launchId === "string" &&
    /^[a-f0-9-]{36}$/.test(decision.launchId);
  const digest = decision?.journalSha256;
  const attached = match && typeof digest === "string" && /^[a-f0-9]{64}$/.test(digest);
  log(
    launchCarrier.diagnostic,
    JSON.stringify({
      endpoint,
      preload,
      main: match ? main : undefined,
      launchId: match ? decision.launchId : undefined,
      journalSha256: attached ? digest : null,
      attached,
    }),
  );
  return attached;
}

export function readInheritedDecision(encoded: string | undefined): unknown {
  try {
    return encoded ? JSON.parse(encoded) : undefined;
  } catch {
    return undefined;
  }
}
