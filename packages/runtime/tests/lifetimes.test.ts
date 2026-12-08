import { expect, test, vi } from "vitest";
import { campaignSession } from "../src/renderer/session/campaign.js";
import { nativeCampaign } from "../src/renderer/session/native.js";

test("promotion clears old owners before cleanup and drops late replies after reacquisition", async () => {
  const session = campaignSession();
  const connection = session.connect("same");
  const closeMount = vi.fn();
  const mount = session.mount("mod", 1, closeMount);
  expect(session.own("mod", vi.fn())).toBeUndefined();
  session.promote(connection, "campaign", 1);
  const close = vi.fn();
  const old = session.own("mod", () => {
    expect(session.own("new", vi.fn())).toBeUndefined();
    close();
  });
  if (!old) throw new Error("Owner missing");
  const pending = Promise.withResolvers<void>();
  const reply = session.dispatch(connection, old, mount, 1, "read", async (request) => {
    await pending.promise;
    return { ...request, value: 42 };
  });

  session.promote(connection, "campaign", 1);
  const successor = session.own("mod", vi.fn());
  expect(close).toHaveBeenCalledTimes(1);
  expect(closeMount).not.toHaveBeenCalled();
  expect(successor).toBeDefined();
  pending.resolve();
  await expect(reply).resolves.toBeUndefined();
  const send = vi.fn(async (stamp) => ({ ...stamp, request: 99, value: 42 }));
  await expect(session.dispatch(connection, old, mount, 1, "read", send)).resolves.toBeUndefined();
  expect(send).not.toHaveBeenCalled();
});

test("connection, campaign, owner, mount and generation retire independently", async () => {
  const session = campaignSession();
  const connection = session.connect("reused");
  session.promote(connection, "same", 1);
  const retireA = vi.fn();
  const retireB = vi.fn();
  const ownerA = session.own("a", retireA);
  const ownerB = session.own("b", retireB);
  if (!ownerA || !ownerB) throw new Error("Owners missing");
  const closeA = vi.fn();
  const closeB = vi.fn();
  const a = session.mount("a", 2, closeA);
  const b = session.mount("b", 2, closeB);
  const send = vi.fn(async (stamp) => ({ ...stamp, value: 42 }));
  session.retireOwner(ownerA);
  await expect(session.dispatch(connection, ownerA, a, 2, "read", send)).resolves.toBeUndefined();
  await expect(session.dispatch(connection, ownerB, b, 2, "read", send)).resolves.toBe(42);
  const replacement = session.mount("b", 3, vi.fn());
  expect(closeB).toHaveBeenCalledTimes(1);
  await expect(session.dispatch(connection, ownerB, b, 2, "read", send)).resolves.toBeUndefined();
  await expect(
    session.dispatch(connection, ownerB, replacement, 2, "read", send),
  ).resolves.toBeUndefined();
  await expect(session.dispatch(connection, ownerB, replacement, 3, "read", send)).resolves.toBe(
    42,
  );
  session.closeMount(a);
  expect(closeA).toHaveBeenCalledTimes(1);
  expect(retireB).not.toHaveBeenCalled();
  session.lost(connection, "same", 1);
  expect(retireA).toHaveBeenCalledTimes(1);
  expect(retireB).toHaveBeenCalledTimes(1);
  expect(replacement.current).toBe(true);
  const next = session.connect("reused");
  session.promote(next, "same", 1);
  const newOwner = session.own("b", vi.fn());
  if (!newOwner) throw new Error("New owner missing");
  await expect(
    session.dispatch(connection, newOwner, replacement, 3, "read", send),
  ).resolves.toBeUndefined();
  await expect(session.dispatch(next, newOwner, replacement, 3, "read", send)).resolves.toBe(42);
  session.disconnect(next);
  expect(replacement.current).toBe(true);
});

test.each(["connection", "session", "epoch", "owner", "mount", "generation", "request"] as const)(
  "native requests reject stale %s at dispatch and delivery",
  async (dimension) => {
    const campaign = nativeCampaign();
    const completion = Promise.withResolvers<number>();
    const session = {
      client: {
        worker: { id: "native" },
        sessionEpoch: 7,
        closed: false,
        status: { sessionId: 17, sessionEpoch: 7 },
        on: () => () => {},
      },
      on: () => () => {},
      dispose: async () => {},
      queryView: vi.fn(() => completion.promise),
      subscribe: vi.fn(),
      unsubscribe: vi.fn(),
      command: vi.fn(),
    };
    campaign.promote(
      () => {},
      () => session,
    );
    const owner = campaign.own("mod", vi.fn());
    if (!owner) throw new Error("Owner missing");
    const mount = campaign.mount("mod", 2, vi.fn());
    const inflight = campaign.request(owner, mount, 2, ["queryView", "view"]);
    const queued = campaign.request(owner, mount, 2, ["queryView", "view"]);
    if (!inflight || !queued) throw new Error("Request missing");
    const reply = inflight();
    expect(session.queryView).toHaveBeenCalledOnce();

    switch (dimension) {
      case "connection":
        await session.dispose();
        break;
      case "session":
        session.client.status = { sessionId: 18, sessionEpoch: 7 };
        break;
      case "epoch":
        session.client.sessionEpoch++;
        break;
      case "owner":
        campaign.retireOwner(owner);
        campaign.own("mod", vi.fn());
        break;
      case "mount":
        campaign.closeMount(mount);
        campaign.mount("mod", 2, vi.fn());
        break;
      case "generation":
        campaign.mount("mod", 3, vi.fn());
        break;
      case "request":
        await expect(inflight()).resolves.toBeUndefined();
        completion.resolve(42);
        await expect(reply).resolves.toBe(42);
        return;
    }

    await expect(queued()).resolves.toBeUndefined();
    expect(session.queryView).toHaveBeenCalledOnce();
    completion.resolve(42);
    await expect(reply).resolves.toBeUndefined();
  },
);

test.each(["operation", "request"] as const)(
  "rejects a mismatched %s in a delivery",
  async (field) => {
    const session = campaignSession();
    const connection = session.connect("transport");
    session.promote(connection, "session", 7);
    const owner = session.own("mod", vi.fn());
    if (!owner) throw new Error("Owner missing");
    const mount = session.mount("mod", 2, vi.fn());
    await expect(
      session.dispatch(connection, owner, mount, 2, "read", async (stamp) => ({
        ...stamp,
        [field]: "wrong",
        value: 42,
      })),
    ).resolves.toBeUndefined();
  },
);
