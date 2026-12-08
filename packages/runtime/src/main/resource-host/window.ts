import { rendererProtocol } from "@geomodforge/contracts";
import { channel, noticeChannel, operationNames } from "../../shared/generation-wire.js";
import type { frameDocument, resourceHost } from "./resource-host.js";

const windowEvent = {
  navigate: "did-navigate",
  processGone: "render-process-gone",
  destroyed: "destroyed",
} as const;

type frame = { url: string; send: (channel: string, value: unknown) => void };
type request = { method: string; url: string };
type session = {
  webRequest: {
    onBeforeRequest(
      filter: { urls: string[] },
      check:
        | null
        | ((
            details: request & { frame?: frame },
            reply: (result: { cancel: boolean }) => void,
          ) => void),
    ): void;
  };
  protocol: {
    handle(scheme: string, serve: (request: request) => unknown): void;
    unhandle(scheme: string): void;
  };
};
type contents = {
  mainFrame: frame;
  session: session;
  on(event: string, callback: () => void): void;
  once(event: string, callback: () => void): void;
};
type resources = ReturnType<typeof resourceHost>;

export function bindWindow(
  resources: resources,
  { webContents }: { webContents: contents },
  page: string,
  ipc: {
    handle(
      channel: string,
      handler: (
        event: { sender: contents; senderFrame: frame | null },
        ...args: unknown[]
      ) => Promise<unknown>,
    ): void;
    removeHandler(channel: string): void;
  },
  respond: (result: ReturnType<resources["serve"]>) => unknown,
) {
  const session = webContents.session;
  let navigated = false;
  let active: { frame: frame; document: frameDocument } | undefined;
  function invalidate() {
    navigated = false;
    const previous = active;
    active = undefined;
    if (previous) resources.forget(previous.document);
  }
  const filter = { urls: [rendererProtocol.wildcard] };
  session.webRequest.onBeforeRequest(filter, (details, reply) => {
    reply({
      cancel:
        !active || details.frame !== active.frame || !resources.allow(details, active.document),
    });
  });
  session.protocol.handle(rendererProtocol.scheme, (request) => respond(resources.serve(request)));
  for (const name of operationNames) {
    ipc.handle(channel + name, ({ sender, senderFrame }, ...args) => {
      if (
        !navigated ||
        sender !== webContents ||
        !senderFrame ||
        senderFrame !== webContents.mainFrame ||
        senderFrame.url !== page
      )
        throw new Error("Renderer operation refused");
      if (active?.frame !== senderFrame) {
        if (active) resources.forget(active.document);
        const document: frameDocument = {
          current: () =>
            navigated &&
            active?.document === document &&
            senderFrame === webContents.mainFrame &&
            senderFrame.url === page,
          send: (subscription, notice) => senderFrame.send(noticeChannel, { subscription, notice }),
        };
        active = { frame: senderFrame, document };
      }
      return resources.invoke(active.document, name, args);
    });
  }
  webContents.on(windowEvent.navigate, () => {
    invalidate();
    navigated = true;
  });
  webContents.on(windowEvent.processGone, invalidate);
  webContents.once(windowEvent.destroyed, () => {
    invalidate();
    for (const name of operationNames) ipc.removeHandler(channel + name);
    session.webRequest.onBeforeRequest(filter, null);
    session.protocol.unhandle(rendererProtocol.scheme);
  });
}
