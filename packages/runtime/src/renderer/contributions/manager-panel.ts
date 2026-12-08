import type { managerActions } from "./manager-actions.js";

type actions = Awaited<ReturnType<typeof managerActions>>;
type selection = { rowKey: string; version: string; source: { kind: string } };

export function managerPanel(
  list: () => Promise<actions>,
  mount: (
    handle: string,
    parent: HTMLElement,
    current: () => boolean,
    track: (close: () => void) => void,
  ) => Promise<(() => void) | undefined>,
) {
  type panel = {
    root: HTMLElement;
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
    if (selected?.source.kind !== "local") {
      close();
      return;
    }
    if (active && (active.rowKey !== selected.rowKey || active.version !== selected.version))
      release();
    const rows = await list();
    if (ticket !== sequence) return;
    const row = rows.find(
      (row) => row.rowKey === selected.rowKey && row.version === selected.version,
    );
    if (
      active?.handle !== row?.handle ||
      active?.status !== row?.status ||
      active?.root.parentElement !== outlet
    )
      release();
    if (!row || row.status === "refused") {
      release();
      return;
    }
    if (active) return;

    const root = outlet.ownerDocument.createElement("section");
    const button = outlet.ownerDocument.createElement("button");
    const admitted = row.status === "admitted";
    button.className = "k mods-tool";
    button.type = "button";
    button.textContent = admitted
      ? "Withdraw Geo ModForge page approval"
      : "Approve Geo ModForge page";
    root.append(button);
    outlet.append(root);
    const state: panel = {
      root,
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
      await mount(
        row.handle,
        root,
        () => active === state,
        (close) => {
          if (active === state) state.close = close;
          else close();
        },
      );
    }
  }

  return { render, close };
}
