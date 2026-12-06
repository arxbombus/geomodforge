---

type: Plan
title: Development
description: Live rebuilds, debugging, local publication and failure recovery.
status: draft
sources:

- resource: "Git b528828:docs/plan/author-workflow.md, development loop and diagnostics."

---

# Development

## Development loop

The game loads a compiled local package on launch. While `geomodkit dev` runs, edit the real project in place. The CLI watches source, compiles affected entries and publishes a complete artifact before the runtime swaps it in. Keep the last working artifact on a build failure and identify the file and error. UI updates should preserve navigation and compatible selection state, dispose the old mount and keep the campaign running. The scratch runner rebuilds and remounts UI. State retention across arbitrary component changes is a future refinement. Data and simulation changes have a clearly reported reload boundary, ordinarily reopening the campaign or starting a new one. Generated hooks only change at the runtime repair or upgrade boundary.

Use a configurable or measured debounce to coalesce editor write bursts. The scratch 100 ms author-side delay and 75 ms game-side delay are tunable. They are separate from economy certification and campaign loading time. A real UI edit should only rebuild and publish the affected development output where feasible.

Show renderer console messages and build errors in the dev terminal with mod attribution and source locations where available. Retain Chromium DevTools for object inspection, stack traces and performance. Scratch Windows DevTools supports **Ctrl+Shift+I** and `geomodkit devtools` through the game console opened by **Ctrl+Shift+O**. Chromium's Dock side control decides whether DevTools docks or opens separately. Worker diagnostics currently go to the game's log. Bringing attributed worker errors into the dev terminal is a proposed improvement. Use a local transport appropriate to each supported platform. See [Prototype evidence](../prototype-evidence.md).

## Local publication and failure recovery

`geomodkit dev` watches a selected project, compiles to a private generation and validates the entire result before atomically publishing a revision pointer outside the live game installation. The selected profile's manager must already have activated this local package. Pair a dev session to this profile, package ID and local folder; require a fresh author opt-in for a changed worker or expanded grants. No debugger or terminal is required for normal launch. Use immutable generation folders and a monotonic build sequence so an older slow compile cannot overwrite a newer success. Hold the previous usable UI artifact until a new generation has registered and successfully mounted. The active campaign owns one client per mod, including its pending sequence and receipt subscription. Mounts subscribe to that client; disposal only detaches the mount. A replacement reads the pending or reconciled state and never resubmits on mount. Prepare CSS/root/route contributions in an inactive host with read-only initial views and deferred side effects, transfer only supported route/focus state, then swap and dispose the previous owner in one commit. Report build or mount failure with source, revision and owner; release pending resources and keep the previous route usable. A changed gameplay entry, dependency graph, scenario, init data or worker ABI requires a fresh activation/boot with the appropriate consent; never pair a UI generation requiring a new worker contract to the existing session. A restart can use the last acknowledged good UI for the same approved local contract. Verify editor save, syntax error, thrown mount, quick successive edits, watcher disconnect/restart, and return to production with author mode closed.
