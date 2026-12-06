---

type: Plan
title: Bindings and generator
description: The hand-authored binding contract, discovery prototype and later build-adapter generation workflow.
status: draft
sources:

- id: scratch-adapter
  resource: "Geoplanetical 1.2.2 pristine worker and scratch installer, plus the read-only treasury selector experiment."

---

# Bindings and generator

Build the first working integrations with a small hand-authored adapter. Prove the [engine bridge](engine-bridge.md), SDK calls, compiled package activation, UI lifecycle, campaign state and data loading against the game. Then explore a generator for the labor that repeats when Geoplanetical updates. The generator belongs to ModKit's release and compatibility tooling. A player installs or repairs a verified adapter, and a mod author continues calling the public API.

## Define a binding before generating it

Give each supported binding a stable ModKit name, native side and phase, argument and result contract, and evidence that distinguishes it from similar game operations. A verified binding can identify a function reference, a call site, a lifecycle point, a command registry entry or a public native protocol operation. Record whether the binding is required to boot or enables a particular capability. Protocol-backed operations can often use a checked identifier and typed adapter directly. A private function needs a verified lookup and a way to attach the runtime in its lexical scope.

For example, `treasury.adjustBn` requires a real ledger read and posting operation in the simulation worker. In the 1.2.2 scratch the worker bridge calls `La` to read, `v3` to credit and `wd` to debit. A later generator could emit a registration like `registerTreasuryBindings({ read: La, credit: v3, debit: wd })` in the native scope where those symbols are valid. The SDK depends on the ledger behavior and units. The adapter owns the private names, invocation context and result mapping. Renderer bindings similarly own the native Finance route and picker lifecycle, and expose a stable page ID and slot to the SDK.

## Explore build-time generation

1. Read the pristine release artifacts and collect their build and hashes. Parse relevant JS into an abstract syntax tree or inspect the existing structured protocol descriptors.
2. Match stable evidence such as named view identifiers, transaction kinds, enclosing call shapes and related fields. Resolve the matched binding in its actual scope and require a unique candidate. Keep required argument and call-shape checks alongside the selector.
3. Emit a small adapter or validated patch description for that exact build. Record source hashes, chosen binding locations, emitted registration, capabilities and diagnostic evidence. Generate install inputs and a reviewable report. Bind only the selected native function in scope or the verified existing protocol operation.
4. Run the adapter in an isolated copy and verify behavior. A treasury credit and debit must affect the correct native ledger by the expected amount. Test navigation, save/resume and any other generated capability as appropriate. Deliberately test a missing or ambiguous selector and an unsupported build.
5. Release a compatibility adapter only for verified inputs. Diagnose unsuccessful or partial discovery so a maintainer can revise the rule or hand-author the changed adapter. See [Runtime and compatibility](runtime-compatibility.md) for delivery and recovery.

The read-only selector experiment found the treasury credit and debit using `treasury_receipt` and `treasury_payment` in the current worker. It found the same declarations after synthetic name changes and rejected a removed receipt marker. The evidence covers those roles and that fixture. Argument changes, altered units, missing call sites and modified behavior still require review and an execution check. An equally named function can have different semantics on a new game build.

Start the generator with one worker operation and one low-risk public/native lookup. Test the unchanged SDK call and unchanged compiled test mod on a second real game build. Track what regeneration handles, what needs manual porting and what must be disabled. Extend generation only when it reduces measured maintenance for the bindings actually in use.
