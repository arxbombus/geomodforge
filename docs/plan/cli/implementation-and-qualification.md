---

type: Plan
title: CLI implementation and qualification
description: Ordered A and G CLI subgates and the independent Windows acceptance suite.
status: draft
sources:

- resource: ".agent-workspace/plans/cli-gate-consolidated.md, ordered A and G subgates and independent exit."

---

# CLI implementation and qualification

## Ordered A CLI subgates

Each numbered item depends on its predecessor and the named native checkpoint inputs in the [implementation sequence](../implementation-sequence.md). Each item produces one independently reviewable result.

1. A1 — Create the Node workspace manifest for `@geoplanetical-modkit/cli`. Verify pnpm lists the package.
2. A1 — Install dependencies only. Pin `gunshi` to `0.37.3` and `ansis` to `4.5.0` in that manifest. Verify both lockfile resolutions and a frozen pnpm install before the first CLI import.
3. A1 — Wire the compiled ESM shebang entry to the public bin. Invoke the installed `geomodkit` shim.
4. A1 — Implement Gunshi root help. Check stdout lists the available author commands and points players to the installer.
5. A1 — Implement version reporting. Compare stdout to the packed manifest.
6. A1 — Map parser failures. An unknown option yields one diagnostic and status 2.
7. A3 — Bind check to the shared validator. An invalid realm import identifies its source and leaves output untouched.
8. A3 — Bind build to the checked compiler. Build each minimal fixture and inspect its complete format-3 inventory.
9. A3 — Record publisher-stage digests using the [transformed-image control](later-gates.md#a3-and-e-distributed-bytes).
10. A4 — Bind init to the treasury scaffold. Verify template contents and refusal of an occupied destination.
11. A4 — Install generated-project dependencies and check the scaffold against built declarations.
12. A5 — Build the localized hook from the scaffold and observe its native news item.
13. A6 — Bind dev to the activated local project. Verify a valid UI edit reaches the running campaign.
14. A6 — Report a rejected generation. Exercise a throwing mount and verify the last good ledger UI still works.
15. A7 — Repeat the combined native lifecycle using all four packaged commands and the standalone restore.

## Ordered G subgates

Each row has one prerequisite and one pass condition. G10 and G11 replay the full suite on a single revision.

| Subgate | Requires | Pass condition |
| --- | --- | --- |
| G1 Explicit selection | A | Selecting a directory without a config reports its attempted path. |
| G2 Discovery | G1 | The nested-project fixture selects the nearest config within the repository boundary, including the root. |
| G3 Config isolation | G2 | The config sentinel remains untouched across help, version and init. |
| G4 Redirected text | G3 | With both streams redirected, an unknown option returns (empty stdout, one plain usage diagnostic on stderr, status 2). |
| G5 Text styling | G4 | Output matches the [per-destination color policy](command-contract.md#cli-contract-and-gate-g-acceptance) across both mixed TTY/pipe directions, CI, dumb terminals and NO_COLOR with inherited FORCE_COLOR. |
| G6 JSON | G5 | With closed stdin, the finite-command success and handled-failure fixtures each satisfy the v1 envelope schema. |
| G7 Failure classification | G6 | The installed shim returns the expected (diagnostic code, status) pair for invalid content and write failure, using distinct codes and status 1. |
| G8 Interrupt cleanup | G7 | Actual Ctrl+C through the shim in a Windows console completes a clean restart cycle (exit 130, immediate restart on the same paths and endpoint). |
| G9 External consumer | G8 | From a fresh external Windows directory, install packed ModKit packages using an initially empty temporary pnpm store and registry access for declared dependencies. Record installation and pass when the consumer-local shim prints the packed version. |
| G9a Windows paths | G9 | A quoted project path containing spaces and Unicode selects the intended project from PowerShell and cmd. |
| G9b Inventory | G9a | Two builds of identical inputs match the independently hashed ordered role inventory. |
| G9c Path containment | G9b | An escaping role path, including one through a junction, is rejected before any external write. |
| G9d Path collisions | G9c | Case-colliding role names are rejected before publication. |
| G9e Output preservation | G9d | After a failed rebuild, the previous successful output matches its recorded hashes. |
| G9f Init preservation | G9e | An occupied init destination retains its original inventory and bytes after refusal. |
| G10 Gate replay | G9f | The independent G exit below passes in full on the recorded revision. |
| G11 Final sanity | User approval of independently reviewed G10 | Add the final sanity subgate and reproduce the full G exit on the combined revision. |

## Independent G exit

**Independent G exit.** Supply a packed CLI, built SDK/components and lockfile inputs to a fresh Windows author directory outside the checkout. Resolve the real pnpm-generated Windows command shim on PATH in both PowerShell and cmd. Use Vitest for command/diagnostic contracts, real child processes for exit codes/streams and packed-package tests for bin, exports and template contents. Run existing source and compiled-package suites and `mise run check:all`. A source-only invocation misses bin packaging and accidental workspace imports.

1. From paths containing spaces and Unicode, generate a project, install its declared dependencies in the test environment, run check from a nested folder, and build with explicit selection from outside. Verify Windows quoting, exit statuses and UTF-8 output. Inspect the native manifest and independently hash distributed role files. Rebuild and compare inventories. Reject an occupied init path, absent config, bad hook and case-colliding or escaping role path (including a junction). Verify existing project/output bytes survive.
2. Capture redirected stdout and stderr independently. Exercise help/version, command and option errors, project failure, plain CI, NO_COLOR, clean JSON, TTY labels, Ctrl+C and watcher restart. Use a project with a config evaluation sentinel to prove help/version/init bypass evaluation. Repeat a failed build followed by a corrected build. Check for locked handles or a stray watcher and verify successful replacement with ordinary Windows file sharing.
3. On the A specimen use the packed tool's artifact with native activation. Edit UI live, force a failed revision, then correct it. Confirm the old UI remains usable until acceptance, one active owner and the same native ledger/session. Quit author tools, restart without them, verify normal player operation and standalone restore. Record the CLI/package versions, adapter/build, invocation, exit status, observed native behavior and restored hashes. G claims Windows author qualification for this specimen. E supplies each later compatibility claim.
