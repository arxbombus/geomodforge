---

type: Plan
title: Ownership at the first engine boundary
description: Worker enrollment, staged migrations and save recovery verification.
status: draft
sources:

- id: native-storage
  resource: "Installed Geoplanetical 1.2.2, resources/mod-kit/modding.txt, Memory and script lifecycle sections, simulation snapshot and save writer."

---

# Ownership at the first engine boundary

A format-3 Geo ModForge worker enters the same nQA/sQA pipeline as ordinary code mods. In the 27160664 worker, pla creates an entry keyed by mod ID with modVersion, rng, state and inbox; sQA clones saved state for the sandbox, calls start for a fresh owner, and calls load for a version change. Build framework persistence on this entry. Reserve an explicit, namespaced schema envelope inside the owner's JSON state. Keep the provider's own definition IDs in it (for example, a focus tree's completed node IDs), and keep a submod's optional content definitions in the content inventory. Other mods receive immutable snapshots or invoke declared provider commands. Ordinary module variables and DOM/view subscription state die with the campaign.

Gate A verifies campaign and owner turnover. Gate D adds per-owner persistence and required-provider checks on reopen. Gate G adds world and scenario compatibility. Preserve the original save on incompatible load.

Migrations operate on a private copy with no external gameplay mutations. Validate each ordered schema step, including JSON round-trip, references and final schema version, and publish only if all required providers initialize in dependency order. On failure retain saved input, original RNG and inbox, release staged registrations, and block affected dependents before ticks or resave. The native version-based load hook alone misses a changed schema under the same package version: reject that ambiguous artifact at inspection, and validate the saved schema envelope at every campaign attach. Reserve a compensating path for native legacy state without the framework envelope. Store the derived weekly cursor with the owner effects at the same closed-day snapshot boundary. Player preferences and local dev revisions live in profile settings outside campaign saves.

Gate D qualifies persistence by opening the game's own GEOSAV v3 file, checking core.sat.mods and independent native readback after reopen, and exercising electron/save-io.js writeVerifiedArtifactFileAsync in the ordinary save flow. Check provider + two consumers, fresh start, same-version load, upgraded schema, bad migration, provider missing and restored, and an interrupted save. Capture before/after save hashes for the failed case and verify restored definition IDs still resolve. A serialized JS object in a unit test cannot demonstrate campaign recovery.
