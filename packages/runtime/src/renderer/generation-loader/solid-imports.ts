import { rendererLinkage } from "@geomodforge/contracts";
import * as web from "@solidjs/web";
import * as solid from "solid-js";

const namespaces = {
  [rendererLinkage.specifiers.web]: web,
  [rendererLinkage.specifiers.solid]: solid,
};

export const hostImports = Object.freeze(
  Object.fromEntries(
    Object.entries(namespaces).flatMap(([specifier, exports]) =>
      Object.entries(exports)
        .sort(([left], [right]) => (left < right ? -1 : Number(left > right)))
        .map(([name, value]) => [rendererLinkage.hostKey(specifier, name), value]),
    ),
  ),
);
