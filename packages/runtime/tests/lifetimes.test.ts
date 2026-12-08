import { treasuryCommand } from "@geomodforge/contracts";
import { expect, test, vi } from "vitest";
import { campaignSession } from "../src/renderer/session/campaign.js";
import { nativeCampaign } from "../src/renderer/session/native.js";
import { treasuryResponse } from "../src/renderer/session/treasury-reply.js";
import { treasuryCommandCode } from "../src/shared/treasury-names.js";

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

test("treasury binds to the worker stamp and settles pending operations on transport loss", async () => {
  try {
    const campaign = nativeCampaign();
    const token = campaign.mount("mod", 1, vi.fn());
    const context = campaign.context("granted", () => token);
    expect(campaign.context("not-declared", () => token).treasury()).toEqual({
      kind: "unavailable",
      reason: "not-declared",
    });
    expect(campaign.context("unavailable-on-build", () => token).treasury()).toEqual({
      kind: "unavailable",
      reason: "unavailable-on-build",
    });
    expect(context.treasury()).toEqual({ kind: "unavailable", reason: "no-active-campaign" });
    const edge = Promise.withResolvers<unknown>();
    let lose = () => {};
    const session = {
      client: {
        worker: { id: "transport" },
        sessionEpoch: 3,
        closed: false,
        status: { sessionId: 7, sessionEpoch: 3, connectionId: crypto.randomUUID() },
        on: () => () => {},
      },
      on: (_event: "error", close: () => void) => {
        lose = close;
        return () => {};
      },
      dispose: async () => {},
      subscribe: vi.fn(),
      unsubscribe: vi.fn(),
      queryView: vi.fn(),
      command: vi.fn((_, [payload]) => {
        if (payload.name === treasuryCommand.credit) return edge.promise;
        return Promise.resolve({
          ok: true,
          code: "mod.command",
          data: {
            modId: "mod",
            name: treasuryCommand.read,
            json: JSON.stringify({
              owner: {
                modId: "mod",
                campaign: {
                  connectionId: payload.args[0],
                  sessionId: payload.args[1],
                  sessionEpoch: payload.args[2],
                },
              },
              requestId: payload.args[3],
              operation: "read",
              outcome: { kind: "issue", reason: "read-failed" },
            }),
          },
        });
      }),
    };
    campaign.promote(
      () => {},
      () => session,
    );
    const access = context.treasury();
    if (access.kind !== "available") throw new Error("Expected treasury");
    await expect(access.value.read()).resolves.toEqual({ kind: "issue", reason: "read-failed" });
    const settled = vi.fn();
    const pending = access.value.creditBn(1).then(settled);
    expect(session.command.mock.calls[1]).toEqual([
      "executeModScriptCommand",
      [
        {
          modId: "mod",
          name: treasuryCommand.credit,
          args: [session.client.status.connectionId, "7", 3, expect.any(String), 1],
        },
      ],
    ]);
    lose();
    await pending;
    expect(settled).toHaveBeenCalledExactlyOnceWith({ kind: "issue", reason: "outcome-unknown" });
    edge.resolve({
      ok: false,
      code: "mod.commandUnknown",
      data: { modId: "mod", name: treasuryCommand.credit },
    });
    await edge.promise;
    await expect(access.value.creditBn(1)).resolves.toEqual({
      kind: "issue",
      reason: "session-ended",
    });
    expect(context.treasury()).toEqual({ kind: "unavailable", reason: "session-ended" });
    expect(settled).toHaveBeenCalledOnce();
    expect(session.command).toHaveBeenCalledTimes(2);
  } finally {
    vi.unstubAllGlobals();
  }
});

test.each([
  {
    code: treasuryCommandCode.unknown,
    kind: "unavailable",
    read: "unavailable",
    credit: "unavailable",
  },
  {
    code: treasuryCommandCode.modFailed,
    kind: "unavailable",
    read: "unavailable",
    credit: "unavailable",
  },
  {
    code: treasuryCommandCode.refused,
    kind: "refused",
    read: "read-failed",
    credit: "credit-rejected",
  },
  {
    code: treasuryCommandCode.commandFailed,
    kind: "command-failed",
    read: "read-failed",
    credit: "outcome-unknown",
  },
  {
    code: treasuryCommandCode.completed,
    kind: "malformed",
    read: "read-failed",
    credit: "outcome-unknown",
  },
  { code: treasuryCommandCode.completed, kind: "matched", read: undefined, credit: undefined },
])("projects a native $code response classified as $kind", async ({ code, kind, read, credit }) => {
  try {
    const campaign = nativeCampaign();
    const token = campaign.mount("mod", 1, vi.fn());
    const status = { sessionId: 7, sessionEpoch: 3, connectionId: crypto.randomUUID() };
    const classifications: string[] = [];
    const session = {
      client: {
        worker: { id: "transport" },
        sessionEpoch: 3,
        closed: false,
        status,
        on: () => () => {},
      },
      on: () => () => {},
      dispose: async () => {},
      subscribe: vi.fn(),
      unsubscribe: vi.fn(),
      queryView: vi.fn(),
      command: vi.fn(async (_, [{ name, args }]) => {
        const data = { modId: "mod", name };
        const identity = {
          owner: { modId: "mod", campaign: { ...status, sessionId: "7" } },
          requestId: args[3],
        };
        const request =
          name === treasuryCommand.read
            ? { ...identity, operation: "read" as const }
            : { ...identity, operation: "credit" as const, amountBn: 1 };
        const outcome =
          name === treasuryCommand.read
            ? { kind: "ok", value: { balanceBn: 1 } }
            : { kind: "ok", value: { beforeBn: 1, afterBn: 2 } };
        const response =
          code === treasuryCommandCode.completed
            ? {
                ok: true,
                code,
                data: {
                  ...data,
                  json:
                    kind === "matched"
                      ? JSON.stringify({ ...identity, operation: request.operation, outcome })
                      : "{",
                },
              }
            : { ok: false, code, data };
        classifications.push(treasuryResponse(response, request, name).kind);
        return response;
      }),
    };
    campaign.promote(
      () => {},
      () => session,
    );
    const access = campaign.context("granted", () => token).treasury();
    if (access.kind !== "available") throw new Error("Expected treasury");
    await expect(access.value.read()).resolves.toEqual(
      read ? { kind: "issue", reason: read } : { kind: "ok", value: { balanceBn: 1 } },
    );
    expect(session.command).toHaveBeenCalledOnce();
    session.command.mockClear();
    await expect(access.value.creditBn(1)).resolves.toEqual(
      credit
        ? { kind: "issue", reason: credit }
        : { kind: "ok", value: { beforeBn: 1, afterBn: 2 } },
    );
    expect(session.command).toHaveBeenCalledOnce();
    expect(classifications).toEqual([kind, kind]);
  } finally {
    vi.unstubAllGlobals();
  }
});
