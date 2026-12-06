---

type: Plan
title: Activation and session consistency
description: Package validation, command and session lifetimes, failure handling and development publication.
status: draft
sources:

- id: installed-game
  resource: "Geoplanetical 1.2.2 renderer, Electron main and preload, native simulation host and mod registry."

---

# Activation and session consistency

Resolve identities, version constraints and required capabilities before running mod entries. Retain the game's code-mod consent in the manager. Stage discovered lifecycle handlers and explicit capability registrations in dependency order, then publish them to the appropriate runtime after validation. A gameplay provider exports its API during setup. The runtime discovers JSON contributions and validates them against provider contracts before initialization or migration uses the composed catalog. Resolve the active scenario and validate replacement catalogs, geometry and system dependencies before the renderer and worker initialize world-bound state. Keep per-campaign registrations and subscriptions bound to that campaign's session identity.

A command travels from the renderer SDK through the native session client to the worker. The adapter validates the active session, mod ownership and arguments, delegates to the right native or mod-owned operation, and returns a typed receipt. UI updates follow the committed result. Reads should coalesce compatible subscriptions and scoped update work. Ignore stale responses after navigation, hot reload or campaign changes. Game writes and storage changes need a defined commit path and retry semantics to avoid duplicate rewards.

On UI hot reload, stage the new artifact and replace mounts while preserving compatible navigation state. On close or campaign change, retire subscriptions, timers and listeners and release mod capabilities for the old session. Simulation and scenario changes have explicit restart or reload boundaries. Report the named unavailable mod or binding and reason in the manager and dev log. Avoid loading a partial registration that leaves a save with mismatched commands, state or rules.

## Activation and failure boundary

Main validates one immutable package image per launch and lists affected failures before handing either realm executable content. Build the plan from native eligible rows, enrich errors before finalizing registry.scripts, and feed the _same_ filtered result to the manager, simulator and renderer. A dependency setup or migration failure after boot is a second failure boundary. Propagate session failure to required consumers before their hooks or UI can act; native Bhr's setup-all/activate-all loops need an explicit readiness check per prerequisite in both passes. Stage registrations until their owner is ready. Related gameplay campaigns with an unmet required save provider stop at compatibility reporting before simulation advances or overwrites a save. Show active-at-launch and desired-next-launch separately.

Development publication is opt-in for one approved local folder and ID in an isolated author profile. A dev overlay may substitute that package's UI bytes only under the existing runtime/worker contract and an explicitly enabled local-author session. Keep it outside the discovery root. Use the same loader and callbacks as the production pack. Reject updates after trust revocation, detach, profile change or an incompatible worker/descriptor digest. Verify a copied Workshop item, player profile and another local mod cannot acquire the development path.

## First-slice ownership

Every active mount gets a disposer and scoped subscriptions. Multiple consumers of the same view with identical parameters share a subscription. For different parameters on a native view keyed only by view ID, use independent snapshots or a keyed adapter projection; a second consumer cannot replace the first consumer's parameters silently. Scope CSS, route focus, shortcut capture and modal cleanup to the mount. Develop lifecycle hooks through the native dispatcher described in [Lifecycle](../lifecycle.md). Full route replacement, provider composition and other targets have separate gate exits in [Implementation sequence](../implementation-sequence.md).
