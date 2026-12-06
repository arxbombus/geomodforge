---

type: Plan
title: Treasury v1 proposal
description: The treasury session API, native command transport, ledger validation and accounting proof.
status: draft
sources:

- id: game-api
  resource: "Installed Geoplanetical 1.2.2, renderer and simulation-worker bundles, public code mod guide and example SDK."

---

# Treasury v1 proposal

The UI package exposes a session-scoped `useTreasury()` with reactive `balanceBn()`, `pending()`, `statusText()`, and asynchronous `read()`, `adjustBn(deltaBn)` and `setBn(targetBn)`. The sandbox API exposes only synchronous player-scoped reads and validated mutations during allowed phases via a build-specific adapter. The worker derives player identity from its campaign. The renderer cannot specify arbitrary ledger accounts or impersonate a different country. A successful result carries countryKey, beforeBn, afterBn and an optional transactionId. A read or a zero-delta request returns equal before/after amounts without a transaction. Use distinguishable errors for session closed, unavailable capability, invalid amount, insufficient funds and native posting failure. Validate nested results at both ends and publish pending/unknown status for connection loss; a fresh read resolves uncertainty about current balance.

A renderer click reaches the generated native mod command for its package via executeModScriptCommand. Use distinct read and write registrations. Mark mutating commands with native rules:true so native integrity accounting remains visible. The generated worker wrapper calls a narrow adapter capability supplied by rQA in the worker's lexical scope, and invokes subscribed lifecycle logic as described in [Lifecycle hooks](../lifecycle.md). The caller does not receive native world objects. The native renderer supports the mod-command transport already; use stable framework-generated command names that pass native validation and reject collisions with author commands. Qhr accepts bounded primitive args and returns a JSON string for an object result. Include a transport/session guard in the adapter before entering the command wrapper, and propagate ledger errors distinctly from Qhr's command-level ok flag.

Read verified cash through Id and b3, then La(world,country). La also has a scalar fallback when there is no ledger owner; reject that condition for this binding. Work in integral native units (Ee and Ze, 10^8 units per billion); require finite, safely representable on-grid inputs, valid nonnegative targets and an affordable debit, without partial payment or financing. Compute set-to-target from the current ledger in the same worker command, including multiple serial clients. Choose v3 for a positive delta and wd for a negative delta, with native purpose/kind attribution; re-read La afterward and use the posted transaction identity. Reject out-of-range inputs before any posting. Render the returned amount; never add to an optimistic renderer balance.

Independent accounting proof on a paused funded country: establish starting cash from the native finance account in a GEOSAV snapshot. Credit 1 bn, debit 0.25 bn, set to the initial value plus 2 bn, then set to that same value again. Native cash must move by +1, −0.25 and +1.25 bn with three distinct balanced journal entries and no fourth entry. Compare the correct country's cash account, both journal legs, transaction IDs, resulting balance and native view after normal save/reopen. Check another country's account stays constant. Exercise a negative target, an off-grid amount, no campaign and an overdraft; verify zero postings for rejected commands. A mock port or a hand-updated treasury scalar cannot satisfy this proof.
