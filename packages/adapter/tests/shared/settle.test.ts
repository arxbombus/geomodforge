import { expect, test, vi } from "vitest";
import { settle } from "../../src/shared/settle.ts";

const action = (operation: string, path: string, run: () => void | Promise<void>) => ({
  operation,
  path,
  run,
});

test("returns a tagged value and no diagnostics after successful cleanup", async () => {
  const use = vi.fn(() => undefined);
  const close = vi.fn();
  const expected = { outcome: { value: undefined }, failures: [] };
  expect(await settle(use, [action("close", "/fixture/close", close)])).toStrictEqual(expected);
  expect(use).toHaveBeenCalledTimes(1);
  expect(close).toHaveBeenCalledTimes(1);
  expect(await settle(() => undefined, [])).toStrictEqual(expected);
});

test("keeps work and ordered cleanup failures without rethrowing them", async () => {
  const trace: string[] = [];
  const workFault = new Error("work");
  const first = new Error("first");
  const last = new Error("last");
  const result = await settle(
    async () => {
      trace.push("work");
      throw workFault;
    },
    [
      action("first", "/fixture/first", async () => {
        await Promise.resolve();
        trace.push("first");
        throw first;
      }),
      action("middle", "/fixture/middle", () => {
        trace.push("middle");
      }),
      action("last", "/fixture/last", () => {
        trace.push("last");
        throw last;
      }),
    ],
    ({ operation }) => {
      trace.push(`observe ${operation}`);
    },
  );
  expect(trace).toEqual(["work", "first", "observe first", "middle", "last", "observe last"]);
  expect(result.outcome).toStrictEqual({ error: workFault });
  expect("error" in result.outcome && result.outcome.error).toBe(workFault);
  expect(result.failures).toStrictEqual([
    { operation: "first", path: "/fixture/first", cause: first },
    { operation: "last", path: "/fixture/last", cause: last },
  ]);
  expect(result.failures[0]?.cause).toBe(first);
  expect(result.failures[1]?.cause).toBe(last);
});

test("keeps falsy work and cleanup causes", async () => {
  const cleanup = [action("close", "/fixture/close", () => Promise.reject(0))];
  const failures = [{ operation: "close", path: "/fixture/close", cause: 0 }];
  expect(
    await settle(() => {
      throw undefined;
    }, cleanup),
  ).toStrictEqual({
    outcome: { error: undefined },
    failures,
  });
  const value = {};
  const result = await settle(() => value, cleanup);
  expect(result).toStrictEqual({ outcome: { value }, failures });
  expect("value" in result.outcome && result.outcome.value).toBe(value);
});
