---

type: Plan
title: Author command contract
description: Packaging, project discovery, command behavior, terminal output and installer ownership.
status: draft
sources:

- resource: ".agent-workspace/plans/cli-gate-consolidated.md, CLI contract and Gate G acceptance."
- resource: "Git b528828:docs/plan/author-workflow.md, scratch tools and installer boundary."

---

# Author command contract

## CLI contract and Gate G acceptance

**Tool selection.** Carry forward Gunshi for command parsing and Ansis for terminal output from the scratch CLI.

**Package and dispatch.** Supply a Node-only ESM author package with a `package.json` bin named `geomodkit`, an executable JS entry with a Node shebang and compiled package exports. Use the repository's Node 24.23.0 and pnpm 12.27.0 pins for qualification. A thin Gunshi layer passes typed options to the scaffold, validator, compiler and watcher. Use the same compiler and package rules in one-shot and watch paths. Keep these dependencies out of game realm entries. Root help lists commands and per-command help gives arguments, outputs and an example. Version reports the packaged CLI version. The native manager retains enablement and consent.

| Invocation | Observable contract |
| --- | --- |
| `geomodkit init <directory>` | Generate the reviewed editable template, including config, entries, CSS and localization. Write only in a new or empty destination. Resolve paths from the caller, preflight collisions, and preserve pre-existing content on error. Report the generated path and the next command. Dependency installation is a separate author action. |
| `geomodkit check [--project <directory>]` | Load the author config, check TS, entry exports, realm imports, required adapter capabilities and package/data contracts available in the current gate. Attribute diagnostics to the responsible source. Leave project output, game and profile untouched. |
| `geomodkit build [--project <directory>]` | Run the same checks, use Vite 8/Rolldown and the Solid 2 transform, then validate a complete staged native format-3 folder. Include classic worker, host-compatible renderer factory, scoped CSS, locale/assets and descriptor inventory as applicable. Publish the output path only after success. Rebuilding identical inputs yields matching distributed role bytes and ordered inventory. A failed build preserves the last usable output. |
| `geomodkit dev [--project <directory>]` | Validate and watch the selected author project. Publish immutable local generations outside the installation. Pair only to the already activated local owner/profile. Report waiting, paired, built, accepted, rejected and restart-required states distinctly. A successful compile alone cannot acknowledge a live mount. A recoverable edit error keeps watching. Disconnect/interrupt releases watchers and transport handles. |

**Project selection.** For check/build/dev an explicit `--project` selects exactly that directory and its `modkit.config.ts`. Otherwise check the working directory, then its ancestors, selecting the nearest config through the nearest repository root inclusive (or volume root outside a checkout). Never search sibling projects. A missing or invalid explicit selection reports the attempted path and fails without falling back. Resolve authored entries and relative outputs against the chosen config directory. Evaluate that trusted TypeScript config only for project commands and only in the author process. Init, help and version bypass config discovery and execution. Build from `src/ui.ts`, `src/simulation.ts`, `data/` and locale/asset declarations as applicable. The game consumes verified compiled artifacts.

**Terminal and automation.** Emit help, version and successful results on stdout. Emit diagnostics, watch events and progress on stderr. Every diagnostic has a stable code, severity, command, explanation and actionable correction, with mod ID, role, file/line/field, target or revision where known. Keep useful text when color is stripped. Apply Ansis to human labels after forming the diagnostic. Select color per destination. A plain pipe, CI, dumb terminal or nonempty `NO_COLOR` gets plain lines, without cursor motion, animation or prompts. Sanitize control characters in author-supplied names, paths and forwarded log text. Long-running dev is explicit and may be stopped with Ctrl+C. Scripts can run init/check/build unattended.

**Machine output.** G adds `--json` to finite project commands. Write one UTF-8 JSON object plus newline on stdout on success or handled failure. Proposed v1 keys are `schemaVersion`, `command`, `ok`, `result` and `diagnostics`. Use null result on failure, an array for diagnostics and a path in successful init/build results. Capture compiler chatter so stdout remains parseable. Keep JSON free of ANSI, including with a forced-color environment. Unknown commands and malformed invocations use plain usage errors and exit 2. Reject `dev --json` as unsupported until an actual streaming consumer defines a contract.

**Process status.** Return 0 for successful one-shot completion, help and version. Return 1 for project/config content errors, unsupported target, compile failure, I/O or fatal dev failure. Return 2 for command syntax errors, missing arguments and incompatible options. Project discovery failure with a syntactically valid invocation is 1. Give distinct diagnostic codes for actionable cases sharing a status. An intentional Ctrl+C on dev closes resources and returns 130. During a recoverable build or mount failure dev emits diagnostics and stays alive. Flush output before returning control to the shell.

**Installer boundary.** Reserve install, restore, repair, uninstall and read-only status for the self-contained player installer. The proposed verbs are executable-independent. Install applies an eligible runtime generation. Restore returns the recorded game files to their exact originals. Repair is scoped to ModKit hooks and runtime state. It classifies the current build and receipt before recovering or applying a supported generation. Uninstall uses verified restore and may retire only ModKit-owned runtime state after successful recovery and verification. Preserve saves, other mods and unrelated backups. A2 owns Windows transactions, locks, journal, restore and failure tests. E owns update/platform distribution evidence. Author help points to the standalone installer. G does not introduce a second writer, a CLI enable command, a Workshop publisher or a Node dependency on players. Until E, the installer runs as repo scripts on the pinned Node toolchain; E packages it as a self-contained player executable.
