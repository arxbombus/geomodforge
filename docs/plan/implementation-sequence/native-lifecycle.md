---

type: Plan
title: A5 through A7. Native lifecycle and combined verification
description: Work units A5 through A7, including news, renderer reload and campaign turnover.
status: draft
sources:

- resource: ".agent-workspace/arena/astra-6.2-high/implementation-sequence.md, candidate B against baseline 7348fc4."

---

# A5 through A7. Native lifecycle and combined verification

| Unit | Depends on; deliverable | Real acceptance and failure control |
| --- | --- | --- |
| A5. Native phase and news | A3 + A4. Discover lifecycle exports, deliver fact/day/month in native order and observe the owner's committed treasury commands. | On a real closing day obtain matching facts for two mods with a dependency. Capture native AI/decision phase markers and per-owner callbacks. Assert AI then provider facts/day/month then consumer facts/day/month then player decisions; use a genuine matching event for both handlers. Log start on first activation, no migration on same version and load on upgrade. With Switzerland and a funded ledger, set below 20,000, then just to it. Use the type-checked generated template and check its notices.milestone key in a single native mods.notice with native journal identity, mod ID, localized key and country; repeat equal-value/read and verify no duplicate. Record native closeTreasuryMonth after player decisions and compare real finance state before and after close. |
| A6. Safe local renderer reload | Stage the build, UI commit/rollback, renderer focus and local author pairing after A4. A6 acceptance also requires A5 delivery of the authored treasury-change hook. | Keep the game open on a campaign and edit visible TSX/text and Tailwind CSS. Confirm changed text/style, same native worker/session, balance and state, one active listener, correct input focus and a working second ledger action. Introduce a syntax/type error, then a valid build that throws while mounting. Current UI, shortcut and command still work; display last-good revision and attributed errors. Correct the edit and race two builds; newest valid revision mounts exactly once. Hold a posted command's reply across a successful remount, then repeat with a throwing mount. Release each reply to the campaign client. Verify the active UI reconciles the same receipt, the disposed or failed mount receives no callback, the native journal gains exactly one entry per request, the hook runs once and the next command posts successfully. A change to simulation.ts requires reactivation/boot. |
| A7. Session turnover and combined verification | A2–A6. Integrate disposal and compatibility behavior across campaign open, save/load, close, switch and crash. | Leave A with UI open and an outstanding read, enter B under a new worker/epoch even if numeric session IDs match. Deliver A's delayed result and stale write; B's balance, route, hooks, listeners and subscriptions must show only B, with stale write rejected before posting. Return to menu, start a second fresh campaign, then switch to a saved campaign. Write a provider-owned marker via the native sandbox, check core.sat.mods in the saved campaign, and verify the marker on reopen while the fresh campaign receives defaults. Verify native notifications and activation exactly once per intended phase. Repeat full A2–A6 on the combined revision, record hashes, cold launch/attach time, action latency, rebuild time and teardown counts against comparable native baseline. Restore and hash originals. |
