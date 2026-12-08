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

The game loads the admitted native folder at normal launch. The built CLI routes development to authoring, which uses the same compiler as the native-folder build. A valid UI generation replaces the old mount in the active campaign. See Local publication and failure recovery for rejection and relaunch behavior.

Use a configurable or measured debounce to coalesce editor write bursts. The scratch 100 ms author-side delay and 75 ms game-side delay are tunable. They are separate from economy certification and campaign loading time. A real UI edit should only rebuild and publish the affected development output where feasible.

Show renderer console messages and build errors in the dev terminal with mod attribution and source locations where available. Retain Chromium DevTools for object inspection, stack traces and performance. In the Windows prototype, **Ctrl+Shift+I** opened DevTools. The prototype's devtools command also opened it through the game console, which opens with **Ctrl+Shift+O**. Chromium's Dock side control decides whether DevTools docks or opens separately. Worker diagnostics currently go to the game's log. Bringing attributed worker errors into the dev terminal is a proposed improvement. Use a local transport appropriate to each supported platform. See [Prototype evidence](../prototype-evidence.md).

## Local publication and failure recovery

After Steam updates to an unknown build, Geo ModForge reports the unsupported build and the game runs unmodded until a matching framework release is available. Once the matching release is installed, the same compiled mod works unless the public API changes or the game removes the underlying feature. See [Platforms and game updates](../runtime-compatibility/platforms-and-game-updates.md).

One compiler builds the native folder and publishes ordered UI generations outside native discovery. Main pairs the admitted folder and identity to the profile and can revoke the feed. Build or load rejection preserves the acknowledged page. A throw after mount retirement disposes partial resources and leaves a retryable panel error. Worker, identity and permission changes require a normal build and relaunch with applicable approval.
