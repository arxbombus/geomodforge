---

type: Plan
title: Phase ledger for 27160664
description: Worker dispatch phases and validation for migrations, treasury hooks and weekly scheduling.
status: draft
sources:

- id: native-hooks
  resource: "Installed Geoplanetical 1.2.2, resources/mod-kit/modding.txt, example-script/main.js and simulation-worker mod script dispatcher."

---

# Phase ledger for 27160664

1. Worker boot calls Bhr after assigning the new simulation. Bhr calls nQA to define geo, evaluate each script in its per-mod sandbox and collect registrations, then sQA to attach state. sQA uses pla's fresh flag for start. A different modVersion triggers load with fromVersion; equal versions skip the migration. That is distinct from a runtime campaign-open event on every successful boot. Close invalidates the old session and drops registrations even if the worker is reused.
2. In renderer/simulation-worker.bundle.js the daily generator yields DAILY_AI_REACTIONS, calls runModScriptDay → phr with monthClosed, yields DAILY_MODS, then calls tickPlayerDecisions. phr snapshots queued facts. For each active owner in order it builds the callbacks for matching facts and that owner's inbox, then day, then month on the closing day, before tickPlayerDecisions and closeTreasuryMonth; ZFt invokes the batch. An observer that expects all mods' daily handlers to finish before any monthly handler would see a different trace. Use two dependency-ordered mods across a month boundary to detect this error.
3. Compile onDay, onMonth and an explicit typed fact subscription to geo.on("day"), geo.on("month") and geo.on("fact", pattern, fn). Use a real world.law_changed fixture event, record its native payload, simulation day and receiving mod. Confirm the observable day close and publication order in the real worker. Local daily observations read committed ledger inputs available to the hook; UI snapshots refresh only after an authoritative response or commit. Native dispatch reports failures via cv; include owner/hook/day in diagnostics and follow native rules for disabling a failing owner. A required capability that fails initialization must make dependent behavior unavailable.
4. Emit onTreasuryChanged only for a committed change from the subscribing owner's command. Compare its receipt before/after once, then publish localized news through geo.notify, chr and native mods.notice. A failed hook is reported separately. An identical retry never dispatches the hook again. Any separately named daily sampling API and its net-zero and save/load semantics belong to later lifecycle design.
5. Attaching a campaign emits no change. Persistent once-per-campaign rewards, in contrast, need an owner state schema and a saved completion marker. Cross-provider writes go through an explicitly published, versioned worker command. Save a failed migration's original state before any resave or further ticks; test both same-version reopen and version upgrade.
6. Weekly is a proposed derived phase. Store or derive the last completed seven-day boundary using the scenario calendar's completed-day index relative to campaign start. At each native committed-day boundary dispatch once for each newly crossed seventh day in chronological order; define per-owner order as fact, daily, derived weekly, native monthly. Persist the cursor and owner effects together in the captured completed-day state. Define new enrollment as starting at the current completed boundary, with no retroactive replay. Validate single-step, batched/fast advance, pause and same-day reload, load either side of day 7, coincident month close and a different start date before exposing the weekly export. If the calendar's day is not committed at phr, move the derived event to a separately verified commit phase and revise the proposed order before release.
