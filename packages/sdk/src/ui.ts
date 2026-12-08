import type { JSX } from "@solidjs/web";
import type { capability, treasury } from "./gameplay.js";

export type authorContext = {
  readonly treasury: () => capability<treasury>;
};

export type pageProps = {
  readonly context: authorContext;
};

export type pageDefinition = {
  title: string;
  component: (props: pageProps) => JSX.Element;
};

export function definePage(definition: pageDefinition): pageDefinition {
  return definition;
}
