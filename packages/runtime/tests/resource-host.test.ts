import { qualificationObservation } from "@geomodforge/contracts";
import { expect, test, vi } from "vitest";
import { devPairing, type openFeed } from "../src/main/resource-host/dev-pairing.js";
import { resourceHost } from "../src/main/resource-host/resource-host.js";
import { bindWindow } from "../src/main/resource-host/window.js";
import { generationMount } from "../src/renderer/mount/generation.js";
import { channel, generationEvent, mountResult } from "../src/shared/generation-wire.js";
import type { launchRow } from "../src/shared/launch-record.js";

test("a still-live URL authorizes only the issuing document and retires on withdrawal", async () => {
  let id = 0;
  const scope = { profile: "profile", folder: "folder", id: "mod", version: "1.0.0" };
  const row: launchRow = {
    public: {
      handle: "row",
      id: "mod",
      version: "1.0.0",
      rowKey: "local:folder|mod",
      status: "admitted",
    },
    scope,
    view: {
      scope,
      baseline: "baseline",
      roles: new Map([["renderer-entry", Uint8Array.of(42)]]),
      unavailable: [],
      treasury: "not-declared",
    },
  };
  const persist = vi.fn();
  const host = resourceHost([row], {
    newId: () => String(++id),
    confirm: async () => true,
    persist,
    withdraw: vi.fn(),
    openFeed: () => vi.fn(),
  });
  const document = { current: () => true, send: vi.fn() };
  const view = await host.invoke(document, "view", ["row"]);
  if (!view || typeof view !== "object" || !("script" in view)) throw new Error("Expected view");
  const request = { method: "GET", url: view.script };
  expect(host.allow(request, document)).toBe(true);
  expect(host.allow(request, { ...document })).toBe(false);
  expect(host.serve({ ...request, method: "POST" })).toBeUndefined();
  expect(host.serve({ ...request, url: `${request.url}?query` })).toBeUndefined();
  expect(host.serve(request)?.bytes).toEqual(Uint8Array.of(42));
  await expect(host.invoke(document, "withdraw", ["row"])).resolves.toBe(true);
  expect(persist).toHaveBeenCalledWith(scope, false);
  expect(host.serve(request)).toBeUndefined();
});

test("detach during candidate load discards it and preserves the applied mount", async () => {
  const applied = vi.fn();
  const candidate = vi.fn();
  const pending = Promise.withResolvers<{ mount(): () => void; discard(): void }>();
  const acknowledge = vi.fn(async () => true);
  const mount = generationMount(
    { claim: vi.fn(async () => true), mount: acknowledge, retry: async () => null },
    () => true,
    "row",
    ({ revision }) =>
      revision === 0
        ? Promise.resolve({ mount: () => applied, discard: vi.fn() })
        : pending.promise,
  );
  const first = {
    handle: "row",
    revision: 0,
    pairing: null,
    script: "a",
    unavailable: [],
    treasury: "not-declared" as const,
  };
  await expect(mount.apply(first)).resolves.toBe(true);
  const replace = mount.apply({ ...first, revision: 1, pairing: "pair", script: "b" });
  mount.detach();
  pending.resolve({ mount: () => vi.fn(), discard: candidate });
  await expect(replace).resolves.toBe(false);
  expect(applied).not.toHaveBeenCalled();
  expect(candidate).toHaveBeenCalledTimes(1);
  expect(acknowledge).toHaveBeenCalledTimes(1);
});

test("a throwing replacement mount acknowledges failure and retires the applied mount", async () => {
  const applied = vi.fn();
  const discard = vi.fn();
  const acknowledge = vi.fn(async () => true);
  const mount = generationMount(
    { claim: vi.fn(async () => true), mount: acknowledge, retry: async () => null },
    () => true,
    "row",
    async ({ revision }) =>
      revision === 0
        ? { mount: () => applied, discard: vi.fn() }
        : {
            mount() {
              throw new Error("Cannot mount");
            },
            discard,
          },
  );
  const first = {
    handle: "row",
    revision: 0,
    pairing: null,
    script: "a",
    unavailable: [],
    treasury: "not-declared" as const,
  };
  await expect(mount.apply(first)).resolves.toBe(true);
  await expect(mount.apply({ ...first, revision: 1, pairing: "pair", script: "b" })).resolves.toBe(
    false,
  );
  expect(acknowledge).toHaveBeenLastCalledWith("row", "pair", 1, "b", "mount-failed");
  expect(discard).toHaveBeenCalledTimes(1);
  expect(applied).toHaveBeenCalledOnce();
  mount.close();
  expect(applied).toHaveBeenCalledTimes(1);
});

test("pairing publishes only the invited scope and retires its feed and URLs", async () => {
  let next = 0;
  const scope = { profile: "profile", folder: "folder", id: "mod", version: "1.0.0" };
  const row: launchRow = {
    public: {
      handle: "row",
      id: "mod",
      version: "1.0.0",
      rowKey: "local:folder|mod",
      status: "admitted",
    },
    scope,
    view: {
      scope,
      baseline: "baseline",
      roles: new Map([["renderer-entry", Uint8Array.of(1)]]),
      unavailable: [],
      treasury: "not-declared",
    },
  };
  const close = vi.fn();
  const openFeed = vi.fn<openFeed>(() => close);
  const host = resourceHost([row], {
    newId: () => String(++next),
    confirm: async () => true,
    persist: vi.fn(),
    withdraw: vi.fn(),
    openFeed,
  });
  const send = vi.fn();
  const document = { current: () => true, send };
  const subscription = await host.invoke(document, "subscribe", ["row"]);
  const foreign = { ...document };
  await expect(host.invoke(foreign, "unsubscribe", [subscription])).resolves.toBe(false);
  await expect(host.invoke(document, "pair", ["row"])).resolves.toBe(true);
  const [invitation, publish] = openFeed.mock.calls[0] ?? [];
  if (!invitation || !publish) throw new Error("Expected pairing feed");
  const snapshot = {
    ...invitation,
    revision: 1,
    roles: new Map([["renderer-entry" as const, Uint8Array.of(2)]]),
  };
  for (const invalid of [
    { folder: "other" },
    { id: "other" },
    { version: "2.0.0" },
    { profile: "other" },
  ]) {
    await publish(async () => ({ ...snapshot, scope: { ...scope, ...invalid } }));
  }
  expect(send).not.toHaveBeenCalled();
  await publish(async () => snapshot);
  expect(send).toHaveBeenCalledTimes(1);
  const view = await host.invoke(document, "view", ["row"]);
  if (!view || typeof view !== "object" || !("script" in view)) throw new Error("Expected view");
  expect(view).toMatchObject({ revision: 1, pairing: invitation.id });
  expect(view).not.toHaveProperty("style");
  const claim = ["row", invitation.id, 1, view.script];
  await expect(host.invoke(document, "mount", [...claim, "applied"])).resolves.toBe(false);
  await expect(host.invoke(document, "claim", claim)).resolves.toBe(true);
  for (const revision of [2, 3]) {
    await publish(async () => ({
      ...snapshot,
      revision,
      roles: new Map([
        ["renderer-entry", Uint8Array.of(revision)],
        ["renderer-style", Uint8Array.of(4)],
      ]),
    }));
  }
  expect(send).toHaveBeenCalledTimes(1);
  await expect(host.invoke(document, "view", ["row"])).resolves.toEqual(view);
  await expect(
    host.invoke(document, "mount", ["row", invitation.id, 0, view.script, "applied"]),
  ).resolves.toBe(false);
  await expect(host.invoke(document, "mount", [...claim, "applied"])).resolves.toBe(true);
  expect(send).toHaveBeenCalledTimes(2);
  const replacementView = await host.invoke(document, "view", ["row"]);
  if (!replacementView || typeof replacementView !== "object" || !("script" in replacementView))
    throw new Error("Expected candidate");
  expect(replacementView).toMatchObject({ revision: 3, style: expect.any(String) });
  await expect(
    host.invoke(document, "claim", ["row", invitation.id, 3, replacementView.script]),
  ).resolves.toBe(true);
  const pending = Promise.withResolvers<typeof snapshot>();
  const late = publish(() => pending.promise);
  await expect(host.invoke(document, "detach", ["row"])).resolves.toBe(true);
  pending.resolve({ ...snapshot, revision: 4 });
  await late;
  expect(close).toHaveBeenCalledOnce();
  expect(send).toHaveBeenCalledTimes(2);
  expect(host.serve({ method: "GET", url: view.script })?.bytes).toEqual(Uint8Array.of(2));
  expect(host.serve({ method: "GET", url: replacementView.script })?.bytes).toEqual(
    Uint8Array.of(3),
  );
  await expect(
    host.invoke(document, "mount", [
      "row",
      invitation.id,
      2,
      replacementView.script,
      mountResult.applied,
    ]),
  ).resolves.toBe(false);
  expect(send).toHaveBeenCalledTimes(2);
  await expect(
    host.invoke(document, "mount", [
      "row",
      invitation.id,
      3,
      replacementView.script,
      mountResult.applied,
    ]),
  ).resolves.toBe(true);
  expect(send).toHaveBeenLastCalledWith(subscription, {
    handle: "row",
    kind: generationEvent.detached,
    view: null,
  });
  expect(send).toHaveBeenCalledTimes(3);
  expect(host.serve({ method: "GET", url: view.script })).toBeUndefined();
  expect(host.serve({ method: "GET", url: replacementView.script })?.bytes).toEqual(
    Uint8Array.of(3),
  );

  await expect(host.invoke(document, "pair", ["row"])).resolves.toBe(true);
  const [replacement, publishReplacement] = openFeed.mock.calls[1] ?? [];
  if (!replacement || !publishReplacement) throw new Error("Expected replacement feed");
  await publishReplacement(async () => ({ ...snapshot, ...replacement }));
  expect(send).toHaveBeenLastCalledWith(
    subscription,
    expect.objectContaining({
      view: expect.objectContaining({ pairing: replacement.id }),
    }),
  );
  await expect(host.invoke(document, "unsubscribe", [subscription])).resolves.toBe(true);
  const reopenedSubscription = await host.invoke(document, "subscribe", ["row"]);
  const opened = await host.invoke(document, "view", ["row"]);
  if (!opened || typeof opened !== "object" || !("script" in opened))
    throw new Error("Expected reopened view");
  await expect(host.invoke(document, "claim", ["row", null, 0, opened.script])).resolves.toBe(true);
  await expect(
    host.invoke(document, "mount", ["row", null, 0, opened.script, "applied"]),
  ).resolves.toBe(true);
  // Closing the last subscription releases the applied delivery.
  await host.invoke(document, "unsubscribe", [reopenedSubscription]);
  await host.invoke(document, "subscribe", ["row"]);
  const reopened = await host.invoke(document, "view", ["row"]);
  if (!reopened || typeof reopened !== "object" || !("script" in reopened))
    throw new Error("Expected reopened view");
  await expect(
    host.invoke(document, "mount", ["row", null, 0, opened.script, "applied"]),
  ).resolves.toBe(false);
  await expect(host.invoke(document, "claim", ["row", null, 0, reopened.script])).resolves.toBe(
    true,
  );
  await expect(
    host.invoke(document, "mount", ["row", null, 0, reopened.script, "applied"]),
  ).resolves.toBe(true);
});

test("a paired snapshot can omit CSS from its admitted role inventory", async () => {
  const scope = { profile: "profile", folder: "folder", id: "mod", version: "1.0.0" };
  const invitation = { id: "pair", scope, baseline: "baseline" };
  const entry = Uint8Array.of(1);
  const open = vi.fn<openFeed>(() => vi.fn());
  const applied = vi.fn();
  const pair = devPairing(
    invitation,
    {
      ...invitation,
      unavailable: [],
      treasury: "not-declared",
      roles: new Map([
        ["renderer-entry", entry],
        ["renderer-style", Uint8Array.of(2)],
      ]),
    },
    { current: () => true },
    open,
    applied,
  );
  const publish = open.mock.calls[0]?.[1];
  if (!publish) throw new Error("Expected pairing feed");
  const roles = new Map([["renderer-entry" as const, entry]]);
  await publish(async () => ({ ...invitation, revision: 1, roles }));
  expect(applied).toHaveBeenCalledExactlyOnceWith(1, roles);
  pair.detach();
});

const frameAuthorizationEvidence = { kind: qualificationObservation.syntheticFrame } as const;

test(`AC3 ${frameAuthorizationEvidence.kind} admits only the issuing frame and survives cancelled navigation`, async () => {
  const scope = { profile: "profile", folder: "folder", id: "mod", version: "1.0.0" };
  const resources = resourceHost(
    [
      {
        public: {
          handle: "row",
          id: "mod",
          version: "1.0.0",
          rowKey: "local:folder|mod",
          status: "admitted",
        },
        scope,
        view: {
          scope,
          baseline: "baseline",
          unavailable: [],
          treasury: "not-declared",
          roles: new Map([["renderer-entry", Uint8Array.of(1)]]),
        },
      },
    ],
    {
      newId: () => "lease",
      confirm: async () => true,
      persist: vi.fn(),
      withdraw: vi.fn(),
      openFeed: () => vi.fn(),
    },
  );
  const page = "file:///renderer/index.html";
  const frame = { url: page, send: vi.fn() };
  const events = new Map<string, () => void>();
  const handlers = new Map<string, (...args: never[]) => Promise<unknown>>();
  const webContents = {
    mainFrame: frame,
    session: {
      webRequest: {
        onBeforeRequest:
          vi.fn<
            Parameters<
              typeof bindWindow
            >[1]["webContents"]["session"]["webRequest"]["onBeforeRequest"]
          >(),
      },
      protocol: { handle: vi.fn(), unhandle: vi.fn() },
    },
    on: (name: string, callback: () => void) => events.set(name, callback),
    once: (name: string, callback: () => void) => events.set(name, callback),
  };
  bindWindow(
    resources,
    { webContents },
    page,
    {
      handle: (name, callback) => {
        handlers.set(name, callback);
      },
      removeHandler: vi.fn(),
    },
    vi.fn(),
  );
  const invoke = (name: string, ...args: unknown[]) =>
    Promise.resolve().then(() =>
      Reflect.apply(handlers.get(channel + name) ?? vi.fn(), null, [
        { sender: webContents, senderFrame: frame },
        ...args,
      ]),
    );
  events.get("did-navigate")?.();
  const view = await invoke("view", "row");
  if (!view || typeof view !== "object" || !("script" in view) || typeof view.script !== "string")
    throw new Error("Expected an issued script URL");
  const check = webContents.session.webRequest.onBeforeRequest.mock.calls[0]?.[1];
  if (!check) throw new Error("Expected the window authorization callback");
  const foreign = { ...frame };
  const request = { method: "GET", url: view.script };
  const inspect = (source: typeof frame) => {
    const reply = vi.fn();
    check({ ...request, frame: source }, reply);
    expect(reply).toHaveBeenCalledOnce();
    return reply.mock.calls[0]?.[0];
  };
  expect(inspect(foreign)).toEqual({ cancel: true });
  expect(inspect(frame)).toEqual({ cancel: false });
  expect(resources.serve(request)?.bytes).toEqual(Uint8Array.of(1));
  events.get("will-navigate")?.();
  events.get("did-start-loading")?.();
  await expect(invoke("list")).resolves.toHaveLength(1);
  await expect(invoke("view", "row")).resolves.toEqual(view);
  events.get("render-process-gone")?.();
  await expect(invoke("list")).rejects.toThrow("Renderer operation refused");
  expect(inspect(frame)).toEqual({ cancel: true });
  expect(resources.serve(request)).toBeUndefined();
});
