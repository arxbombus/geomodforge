import { qualificationFixture as fixtureRecord } from "@geomodforge/contracts";
import { definePage } from "@geomodforge/sdk";
import { createSignal, For, onCleanup } from "solid-js";

export function pageForOwner(owner: typeof fixtureRecord.primary | typeof fixtureRecord.secondary) {
  return definePage({
    title: "Qualification Panel",
    component: ({ context }) => {
      const [count, setCount] = createSignal(0);
      const [balance, setBalance] = createSignal<number | string>("—");
      const buttons = [{ type: "button", "aria-label": fixtureRecord.counterLabel }] as const;
      const mountId = Array.from(crypto.getRandomValues(new Uint32Array(4))).join("-");
      const record = (
        kind: (typeof fixtureRecord)[keyof Pick<
          typeof fixtureRecord,
          "mounted" | "retired" | "response" | "counter"
        >],
        values: { before?: number; after?: number } = {},
      ) => console.info(fixtureRecord.tag, JSON.stringify({ kind, owner, mountId, ...values }));
      const respond = () => record(fixtureRecord.response);
      let mounted = true;
      document.addEventListener(fixtureRecord.stimulus, respond);
      record(fixtureRecord.mounted);
      onCleanup(() => {
        mounted = false;
        document.removeEventListener(fixtureRecord.stimulus, respond);
        record(fixtureRecord.retired);
      });

      function increment() {
        const before = count();
        const after = setCount(before + 1);
        record(fixtureRecord.counter, { before, after });
        document.dispatchEvent(new Event(fixtureRecord.stimulus));
      }

      async function read() {
        const access = context.treasury();
        if (access.kind !== "available") return;
        const result = await access.value.read();
        if (mounted) setBalance(result.kind === "ok" ? result.value.balanceBn : result.reason);
      }

      async function credit() {
        const access = context.treasury();
        if (access.kind !== "available") return;
        const result = await access.value.creditBn(1);
        if (mounted) setBalance(result.kind === "ok" ? result.value.afterBn : result.reason);
      }

      return (
        <section class={fixtureRecord.panelClass}>
          <For each={buttons}>
            {(props) => (
              <button {...props} onClick={increment}>
                {count()}
              </button>
            )}
          </For>
          <button type="button" onClick={read}>
            {fixtureRecord.read}
          </button>
          <button type="button" onClick={credit}>
            {fixtureRecord.credit}
          </button>
          <output>{balance()}</output>
        </section>
      );
    },
  });
}

export const page = pageForOwner(fixtureRecord.primary);
