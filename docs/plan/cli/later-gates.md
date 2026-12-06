---

type: Plan
title: Later CLI gates
description: CLI extensions for gates B through F and fixtures for package selection, distributed bytes and parsing.
status: draft
sources:

- resource: ".agent-workspace/plans/cli-gate-consolidated.md, later CLI gates and fixtures."

---

# Later CLI gates

## CLI additions owned by later gates

| Gate | Addition to existing commands | Evidence required with that gate |
| --- | --- | --- |
| B | Check route params, named slots, native targets and removal/replacement claims against the selected build catalog. Build two separate packages using host components, and use dev on a composed page. | Diagnose a misspelled target with owner and location. From built Finance/Stocks packages verify the badge and replacement coexist, navigation, focus and cleanup. |
| C | Check provider versions, capabilities, required/optional edges and declared state schema. With a supplied package set, explain missing, incompatible or cyclic requirements using the shared resolver. Build provider/submod inventories. | Preflight the focus-tree provider and two submods. Compare predicted graph with Manage Mods and exercise actual failure propagation, migration and save reopen in game. Label installed/consent information unavailable when checking a project alone. |
| D | Extend check/build to versioned references, schema, deterministic folder ordering, replacement/removal and cross-file provenance. Include effective inputs for the certified initialization contract. | Attribute a dangling ID to file, field and owner. Compare emitted inventories, then verify the native day-zero cache hit/miss and ledger using the compiled content. The worker owns solving and caching. |
| E | Extend build with private/shared/fallback dependency and notice inventories and staged-byte verification. Package the installer as a self-contained Windows x64 executable with status parity and an empty target/profile write trace. Report target build, realm and verified player platforms. Author qualification covers Windows x64. | Test Steam upload through the authorized native publisher and verify dependency notices and activation, including a missing required dependency in the downloaded package set. Compare independently hashed native staging with downloaded Workshop bytes after the round-trip. Run the same compiled artifact on the second supported release and native macOS arm64, including standalone installer repair/restore. |
| F | Check scenario and system ownership, world IDs, calendar, disabled systems and map references. Build conversion assets and worker/renderer indexes from the same inputs. | Attribute a conflicting owner or dangling world ID. Load a historical edit and fictional world, compare selection and worker IDs, and replay vanilla and conversion save/checkpoint isolation. |

## Later-gate fixtures

Plan a separate small subgate for each validator, inventory change, dev diagnostic and native comparison. B reports the affected mount on rejected composition. D reports initialization changes and F reports world/system changes as requiring a new boot.

**C package selection.** Run `geomodkit check --project ./focus-tree --package-set ./fixtures/set.json --json` from the fixture root. Use this invocation as the parser fixture and include --package-set in check help. Resolve the set filename from the caller and package directories from the JSON file. Use compiled directories and exact manifest IDs. For example:

```json
{
  "packages": ["./built/focus-tree", "./built/north", "./built/south"],
  "roots": ["north", "south"]
}
```

Both roots require focus-tree ^1.0.0. With provider 1.0.0 expect one provider ordered before both roots. Omit its directory for MISSING_PROVIDER or substitute version 2.0.0 for INCOMPATIBLE_PROVIDER. Both errors identify the requiring root and range and exit 1. Compare the same bytes and roots in Manage Mods, recording observed enablement and consent separately from the static prediction.

### A3 and E distributed bytes

Record role, relative path and independently computed SHA-256 at build and final native staging. Require equality for copied JS, CSS, worker, descriptors, locales and unchanged assets. Use a fixed lossless PNG carrying a tEXt field named Comment with value ModKitFixture. Independently decode the input and final staged PNG to RGBA8. Require identical dimensions and pixel bytes, presence of the known field on input and its absence after staging. Record both paths and their distinct SHA-256 digests. At E compare every downloaded role to its final staged digest and reject missing, extra or altered files.

**Parser failures.** Even with --json, malformed arguments yield empty stdout and one plain stderr diagnostic. A valid failed build returns status 1 with ok false, null result and a diagnostic in its JSON envelope.
