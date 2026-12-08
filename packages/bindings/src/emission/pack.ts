import type {
  bindingGroup,
  bindingKey,
  bindingPack,
  bindingReport,
} from "@geoplanetical-modkit/contracts";

export type generatedBindings = { pack: bindingPack<bindingGroup>; report: bindingReport };

function orderedGroup(group: bindingGroup): bindingGroup {
  const realms = Object.keys(group.symbolSlots).sort() as (keyof bindingGroup["symbolSlots"])[];
  return {
    hooks: group.hooks,
    symbolSlots: Object.fromEntries(realms.map((realm) => [realm, group.symbolSlots[realm]])),
    unpackedEvidence: [...group.unpackedEvidence].sort((a, b) =>
      a.path < b.path ? -1 : Number(a.path > b.path),
    ),
  };
}

export function packBindings(
  key: bindingKey,
  boot?: bindingGroup,
  treasury?: bindingGroup,
): generatedBindings["pack"] {
  return {
    key,
    ...(boot && { boot: orderedGroup(boot) }),
    capabilities: treasury ? { treasury: orderedGroup(treasury) } : {},
  };
}
