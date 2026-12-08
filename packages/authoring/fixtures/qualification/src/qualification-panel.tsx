import { definePage } from "@geomodforge/sdk";
import { createSignal, For, onCleanup } from "solid-js";

export const page = definePage({
  title: "Qualification Panel",
  component: ({ context }) => {
    const [count, setCount] = createSignal(0);
    const [balance, setBalance] = createSignal<number | string>("—");
    const buttons = [{ type: "button", "aria-label": "Counter" }] as const;
    let mounted = true;
    onCleanup(() => {
      mounted = false;
    });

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
      <section class="qualification-panel">
        <For each={buttons}>
          {(props) => (
            <button {...props} onClick={() => setCount(count() + 1)}>
              {count()}
            </button>
          )}
        </For>
        <button type="button" onClick={read}>
          Read treasury
        </button>
        <button type="button" onClick={credit}>
          Credit one billion
        </button>
        <output>{balance()}</output>
      </section>
    );
  },
});
