import { labelFor } from "../shared/build-label.js";
import { once } from "../shared/dispose.js";
import type { hostBridge } from "../shared/generation-wire.js";
import { managerActions as actions } from "./contributions/manager-actions.js";
import { managerPanel } from "./contributions/manager-panel.js";
import { generationMount } from "./mount/generation.js";
import { type importPage, loadPage } from "./mount/page-loader.js";
import { nativeCampaign } from "./session/native.js";

export const label = labelFor("renderer");
const campaign = nativeCampaign();
export const { promote, own, retireOwner } = campaign;
let bridge: hostBridge | undefined;
let document: unknown;
let importRoleModule: importPage;
const mounts = new Set<() => void>();

export function connect(
  window: {
    geomodforge?: hostBridge;
    document: unknown;
    addEventListener(name: "pagehide", listener: () => void): void;
  },
  importRole: importPage,
) {
  importRoleModule = importRole;
  bridge = window.geomodforge;
  document = window.document;
  window.addEventListener("pagehide", () => {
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

export const manager = managerPanel(managerActions, (handle, outlet, current, track) =>
  mount(handle, (view) => loadPage(outlet, view, importRoleModule), current, track),
);

export async function mount(
  handle: string,
  load: (
    view: Parameters<Parameters<typeof generationMount>[3]>[0],
    request: (
      owner: Parameters<typeof campaign.request>[0],
      operation: Parameters<typeof campaign.request>[3],
    ) => ReturnType<typeof campaign.request>,
  ) => ReturnType<Parameters<typeof generationMount>[3]>,
  current = () => true,
  track?: (close: () => void) => void,
) {
  const host = bridge;
  const owner = document;
  if (!host || !owner) return;
  const row = (await host.list()).find((row) => row.handle === handle);
  if (!row || document !== owner || !current()) return;
  let mounted: ReturnType<typeof campaign.mount> | undefined;
  const controller = generationMount(
    host,
    () => document === owner && current(),
    handle,
    async (view) => {
      let token: typeof mounted;
      const loaded = await load(
        view,
        (owner, operation) => token && campaign.request(owner, token, view.revision, operation),
      );
      return {
        ...loaded,
        committed(close) {
          token = campaign.mount(row.id, view.revision, close);
          mounted = token;
        },
      };
    },
  );
  const subscription = await host.subscribe(handle, ({ view }) => {
    if (view) void controller.apply(view).catch(() => {});
    else controller.detach();
  });
  const close = once(() => {
    mounts.delete(close);
    if (mounted) campaign.closeMount(mounted);
    controller.close();
    subscription();
  });
  if (document !== owner || !current()) {
    close();
    return;
  }
  mounts.add(close);
  track?.(close);
  try {
    const view = await host.view(handle);
    if (view) await controller.apply(view);
    return close;
  } catch (error) {
    close();
    throw error;
  }
}
