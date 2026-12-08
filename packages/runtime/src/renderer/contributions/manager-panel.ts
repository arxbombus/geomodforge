import { rendererManagerApi } from "@geomodforge/contracts";
import { rowStatus } from "../../shared/generation-wire.js";
import { inventoryField, inventoryOrigin } from "../../shared/inventory-record.js";
import type { managerActions } from "./manager-actions.js";

const managerClass = { button: "k", tool: "mods-tool" } as const;

type actions = Awaited<ReturnType<typeof managerActions>>;
type selection = {
  id: string;
  rowKey: string;
  version: string;
  [inventoryField.source]: { kind: string };
};

export function managerPanel(
  list: () => Promise<actions>,
  mount: (
    handle: string,
    parent: HTMLElement,
    current: () => boolean,
    track: (close: () => void) => void,
    showRetry: (retry?: () => Promise<void>) => void,
  ) => Promise<(() => void) | undefined>,
) {
  type panel = {
    root: HTMLElement;
    id: string;
    rowKey: string;
    version: string;
    handle: string;
    status: actions[number]["status"];
    close?: () => void;
  };
  let active: panel | undefined;
  let sequence = 0;

  function release() {
    const previous = active;
    active = undefined;
    previous?.close?.();
    previous?.root.remove();
  }
  function close() {
    ++sequence;
    release();
  }

  async function render(outlet: HTMLElement, selected: selection | undefined) {
    const ticket = ++sequence;
    if (selected?.[inventoryField.source].kind !== inventoryOrigin.local) {
      close();
      return;
    }
    if (
      active &&
      (active.id !== selected.id ||
        active.rowKey !== selected.rowKey ||
        active.version !== selected.version)
    )
      release();
    const rows = await list();
    if (ticket !== sequence) return;
    const row = rows.find(
      (row) =>
        row.id === selected.id &&
        row.rowKey === selected.rowKey &&
        row.version === selected.version,
    );
    if (
      active?.handle !== row?.handle ||
      active?.status !== row?.status ||
      active?.root.parentElement !== outlet
    )
      release();
    if (!row || row.status === rowStatus.refused) {
      release();
      return;
    }
    if (active) return;

    const root = outlet.ownerDocument.createElement("section");
    const button = outlet.ownerDocument.createElement("button");
    const admitted = row.status === rowStatus.admitted;
    button.className = `${managerClass.button} ${managerClass.tool}`;
    button.type = "button";
    button.textContent = admitted
      ? "Withdraw Geo ModForge page approval"
      : "Approve Geo ModForge page";
    root.append(button);
    outlet.append(root);
    const state: panel = {
      root,
      id: selected.id,
      rowKey: selected.rowKey,
      version: selected.version,
      handle: row.handle,
      status: row.status,
    };
    active = state;
    button.onclick = async () => {
      button.disabled = true;
      try {
        if (await (admitted ? row.withdraw() : row.approve())) {
          if (active === state) {
            state.close?.();
            button.textContent = admitted
              ? "Geo ModForge page approval withdrawn"
              : "Geo ModForge page approved for next launch";
          }
          return;
        }
      } catch {
        // The native document may have closed while the dialog was open.
      }
      button.disabled = false;
    };
    if (admitted) {
      let failure: HTMLElement | undefined;
      await mount(
        row.handle,
        root,
        () => active === state,
        (close) => {
          if (active === state) state.close = close;
          else close();
        },
        (retry) => {
          failure?.remove();
          failure = undefined;
          if (!retry || active !== state) return;
          failure = outlet.ownerDocument.createElement("div");
          const message = outlet.ownerDocument.createElement("p");
          message.textContent = "The Geo ModForge page could not be opened.";
          const button = outlet.ownerDocument.createElement("button");
          button.type = "button";
          button.textContent = "Retry";
          button.onclick = async () => {
            button.disabled = true;
            try {
              await retry();
            } finally {
              button.disabled = false;
            }
          };
          failure.append(message, button);
          root.append(failure);
        },
      );
    }
  }

  return { [rendererManagerApi.render]: render, [rendererManagerApi.close]: close };
}
