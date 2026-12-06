---

type: Reference
title: 2026-12-06 build audit
description: Installation provenance, scratch implementation details and outstanding release evidence.
status: stable
sources:

- id: scratch
  resource: "Local ignored playground checkout, its README, dev and debug scripts, installed CLI, game patch, SDK and demo template."
- id: game
  resource: "Installed Windows Geoplanetical 1.2.2, Steam build 27160664, companion code-mod guide and isolated test runs."

---

# 2026-12-06 build audit

Baseline design commit 7348fc4235b9e6216f08097f04fe93b51a5882df. Read the Steam manifest at D:/Steam/steamapps/appmanifest_940230.acf (build 27160664). The inspected installation is D:/Steam/steamapps/common/Geoplanetical. Its ASAR package reports version 1.2.2 and entry electron/main.js. Read the ASAR header and unpacked worker and computed SHA-256. The active header 24d1fdac4e9a75e5f2978af706d8e694c887f823b5ebb26961bd915e8adcc4e5 and worker 5d6fb5de9d07fbd5ed4b8b92025276895f61b300791da96e783a9ce295cd6562 match .geomodkit-scratch/install.json patched values; the executable's 64-byte field at the journal offset 234162543 contains the active header digest. The active archive is 3933464796 bytes. This installation contains the scratch patch.

Read the saved pre-scratch header (SHA-256 aed271a2cf3c1cd585aa9fc597c8e7f1dc721a46feb0b17825ad59742fd74fb4), used its offsets to read packed source entries, and verified each entry used in the seam trace against that header's integrity hash. Read the saved pre-scratch worker (d9025bbe8d48a6600d1fd2c1bcb6e90f6e2fdf9055282cb46d947089d49391da) and verified its header entry. The .arx-geomods/backups/bundle/state.json record reports uninstalled and agrees on those original header and worker hashes. These are local provenance checks. A separately acquired clean release, full-file hash manifest, actual embedded runtime versions, isolated launch, save round-trip and Workshop download remain release evidence to collect. No game launch or installation was performed during this audit.

The first experiment's dev.mjs/debug.mjs/worker.mjs and treasury.ts/counter.tsx use a launch mirror, debugger and scratch command. The later installed/patch_game.py attaches at createWindow/loadFile, finance Stocks rendering, worker dispatch and observation; installed/main.cjs refreshes a single file into the renderer. installed/geomodkit.mjs builds separate Vite/Solid and worker graphs and renames current.json; installed/renderer.tsx and template/src show the page, route and milestone. Its worker-hook.js loads JS with Node require and reads project data outside native activation. Treat the single artifact, hard-coded paths, named pipe, polling and editor shortcuts as local experiments. In the sibling geoplanetical-mods repo, src/arx_geomods/asar.py demonstrates checked packed/unpacked reads and the Windows integrity carrier, and paths.py demonstrates Steam-library/explicit-root discovery. None of these helpers is a player dependency.

The supplied resources/mod-kit/examples/example-script/{mod.json,main.js} independently illustrate format 3, lifecycle, geo.state, geo.notify and named native mod commands. The engine, lifecycle and author-workflow patches record exact source functions, proposed adaptations and integration checks. All gate exits in this candidate are prospective.
