import type { rendererApi } from "@geomodforge/contracts";
import {
  launchCarrier,
  qualificationSignal,
  readRecord,
  realmId,
  rendererBridgeKey,
} from "@geomodforge/contracts";
import { labelFor } from "../shared/build-label.js";
import { once } from "../shared/dispose.js";
import { generationEvent, type hostBridge, pageEvent } from "../shared/generation-wire.js";
import { launchEntry } from "../shared/launch-decision.js";
import { managerActions as actions } from "./contributions/manager-actions.js";
import { managerPanel } from "./contributions/manager-panel.js";
import { classicScript } from "./generation-loader/classic-script.js";
import { hostImports } from "./generation-loader/solid-imports.js";
import { generationMount } from "./mount/generation.js";
import { type importPage, loadPage } from "./mount/page-loader.js";
import { nativeCampaign } from "./session/native.js";

export const label = labelFor(realmId.renderer);
const campaign = nativeCampaign();
type pageContext = ReturnType<typeof campaign.context>;
export const { promote, own, retireOwner } = campaign;
let bridge: hostBridge | undefined;
let document: unknown;
let importRoleModule: importPage;
const mounts = new Set<() => void>();

export function connect(
  window: Window & {
    [rendererBridgeKey]?: hostBridge;
    [launchCarrier.bridge]?: { decision: unknown; preload: unknown };
  },
  requireDecision = false,
) {
  if (window.top !== window) return;
  const launch = window[launchCarrier.bridge];
  if (
    requireDecision &&
    !launchEntry(launch?.decision, label, console.info, launch?.preload ?? null)
  )
    return;
  const launchId = readRecord(launch?.decision)?.launchId;
  importRoleModule = classicScript(window, hostImports, (kind, identity, registrations) => {
    console.info(
      qualificationSignal.tag,
      JSON.stringify({
        kind,
        launchId,
        realm: realmId.renderer,
        ...identity,
        registrations,
      }),
    );
  });
  bridge = window[rendererBridgeKey];
  if (bridge && typeof launchId === "string")
    console.info(
      qualificationSignal.tag,
      JSON.stringify({
        kind: qualificationSignal.rendererReadiness,
        launchId,
        realm: realmId.renderer,
      }),
    );
  document = window.document;
  window.addEventListener(pageEvent.hide, () => {
    manager.close();
    document = undefined;
    bridge = undefined;
    campaign.disconnect();
    for (const close of mounts) close();
  });
}

export function managerActions() {
  return bridge ? actions(bridge) : Promise.resolve([]);
}

export const manager = managerPanel(managerActions, (handle, outlet, current, track, showRetry) =>
  mount(
    handle,
    (view, _, context, signal) => loadPage(outlet, view, importRoleModule, context, signal),
    current,
    track,
    showRetry,
  ),
);

export async function mount(
  handle: string,
  load: (
    view: Parameters<Parameters<typeof generationMount>[3]>[0],
    request: (
      owner: Parameters<typeof campaign.request>[0],
      operation: Parameters<typeof campaign.request>[3],
    ) => ReturnType<typeof campaign.request>,
    context: pageContext,
    signal: AbortSignal,
  ) => ReturnType<Parameters<typeof generationMount>[3]>,
  current = () => true,
  track?: (close: () => void) => void,
  showRetry?: (retry?: () => Promise<void>) => void,
) {
  const host = bridge;
  const owner = document;
  if (!host || !owner) return;
  const row = (await host.list()).find((row) => row.handle === handle);
  if (!row || document !== owner || !current()) return;
  const controller = generationMount(
    host,
    () => document === owner && current(),
    handle,
    async (view, signal) => {
      let token: ReturnType<typeof campaign.mount> | undefined;
      const loaded = await load(
        view,
        (owner, operation) => token && campaign.request(owner, token, view.revision, operation),
        campaign.context(view.treasury, () => token),
        signal,
      );
      return {
        ...loaded,
        activate() {
          const current = campaign.mount(row.id, view.revision, () => {});
          token = current;
          return () => campaign.closeMount(current);
        },
      };
    },
    showRetry,
  );
  let close: (() => void) | undefined;
  let withdrawn = false;
  let published = false;
  const subscription = await host.subscribe(handle, (notice) => {
    if (notice.kind === generationEvent.publication) {
      published = true;
      void controller.apply(notice.view).catch(() => {});
    } else if (notice.kind === generationEvent.detached) controller.detach();
    else {
      withdrawn = true;
      close?.();
    }
  });
  const release = once(() => {
    mounts.delete(release);
    controller.close();
    subscription();
  });
  close = release;
  if (withdrawn || document !== owner || !current()) {
    release();
    return;
  }
  mounts.add(release);
  track?.(release);
  try {
    const view = await host.view(handle);
    if (view && !published) await controller.apply(view);
    return release;
  } catch (error) {
    release();
    throw error;
  }
}

export type rendererApiContract = Pick<typeof import("./entry.js"), rendererApi>;
