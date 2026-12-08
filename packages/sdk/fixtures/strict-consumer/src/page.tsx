import {
  type authorContext,
  definePage,
  type pageDefinition,
  type pageProps,
} from "@geoplanetical-modkit/sdk";
import type { JSX } from "@solidjs/web";

type equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
const sameElement: equal<ReturnType<pageDefinition["component"]>, JSX.Element> = true;
const sameProps: equal<Parameters<pageDefinition["component"]>[0], pageProps> = true;
const sameContext: equal<pageProps["context"], authorContext> = true;

definePage({
  title: "Invalid page",
  // @ts-expect-error Symbols cannot be rendered.
  component: () => Symbol(),
});

export const page = definePage({
  title: "Treasury",
  component: ({ context }) => {
    const typedContext: authorContext = context;
    async function credit() {
      const available = typedContext.treasury();
      // @ts-expect-error Availability must be narrowed before accessing the handle.
      available.value;
      if (available.kind === "unavailable") return available.reason;
      const treasury = available.value;

      const read = await treasury.read();
      if (read.kind === "issue") {
        // @ts-expect-error Issues have no confirmed balance.
        read.value.balanceBn;
        switch (read.reason) {
          case "unavailable":
          case "session-ended":
          case "read-failed":
            return read.reason;
          default: {
            const exhaustive: never = read.reason;
            return exhaustive;
          }
        }
      }
      const balanceBn: number = read.value.balanceBn;

      // @ts-expect-error Credits take a numeric amount in billions.
      await treasury.creditBn("1");
      const result = await treasury.creditBn(1);
      if (result.kind === "ok") {
        const { beforeBn, afterBn } = result.value;
        return balanceBn + afterBn - beforeBn;
      }
      switch (result.reason) {
        case "unavailable":
        case "session-ended":
        case "invalid-amount":
        case "credit-rejected":
          return result.reason;
        case "outcome-unknown":
          return treasury.read();
        default: {
          const exhaustive: never = result.reason;
          return exhaustive;
        }
      }
    }

    return (
      <button type="button" disabled={!(sameElement && sameProps && sameContext)} onClick={credit}>
        Credit one billion
      </button>
    );
  },
});
