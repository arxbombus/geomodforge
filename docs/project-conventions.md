---

type: Reference
title: Project conventions
description: Code naming, authoring conventions and existing repository tooling.
sources:

- id: repository-tools
  resource: ../mise.toml
- id: package-toolchain
  resource: ../package.json

---

# Project conventions

Use **kebab-case for all filenames, folder names and command-line arguments**. This applies to every authored file and folder name (source files, scripts, tests, Markdown and assets) and to CLI flags and subcommands. Task names such as `check:docs` join kebab-case segments with colons. Root files that tools discover by name keep their conventional spelling: `AGENTS.md`, `CLAUDE.md`, `README.md` and `CHANGELOG.md`. Examples include `stock-market-page.tsx`, `treasury-badge.tsx` and `--package-set`. Use **lower camel case for functions, variables, types and configuration keys**, such as `defineMod`, `stockMarketPageProps` and `balanceBn`. Keep identifiers at external boundaries in the spellings the respective tools or protocols require. Examples include `package.json`, package names such as `@geomodforge/components` and game IDs such as `finance.stock-market`. Preserve identifiers already published to saves or the Workshop.

Use **PascalCase component bindings in JSX** with ordinary named ESM imports, for example `import { Button, InputPrimitive } from "@geomodforge/components"` in `treasury-page.tsx`. Render them as `<Button>` and `<InputPrimitive />`. JSX interprets lowercase tags as DOM elements. The same convention applies to local components rendered as tags. A function passed directly as a registry value can use lower camel case. See the [Solid component tutorial](https://docs.solidjs.com/tutorial/components/).

Use TypeScript for framework and mod code, TSX where the module renders Solid markup, and plain CSS or Tailwind for styles. Use folder-based JSON and editable asset formats for [authored data](plan/data.md). The build emits executable JavaScript and validated data for the game. Carry names and units through the public API. For example, `balanceBn` and `setBn(amount)` explicitly refer to billions.

**No untyped boundary strings.** Every name that crosses a module, realm, process or game boundary comes from one typed source and is never retyped as a literal. This includes URL schemes, IPC channels, globals such as the registration broker, DOM data attributes, command names, role paths, CSP sources, file members and diagnostic codes. Declare each family once in `@geomodforge/contracts` when more than one package uses it, otherwise in the owning module. A family with values used at runtime or interpolated into generated code or CSP must be declared as an `as const` value object with types derived from it. Use a type-only literal union as the declaration only for a type-only family. Generate per-build literal-union types for native game route IDs and page IDs, deriving them from the generated value objects when those families have runtime values. Expose an augmentable registry interface for autocompletion. Runtime code never names minified game symbols. It uses semantic names, and the per-build bindings pack maps them to the game's identifiers. Reviews block new raw boundary literals.

The repository's starting configuration was adapted from the caplab-studio-ts tooling. The project uses pnpm **12.27.0**, Node **24.23.0** through `devEngines.runtime`, mise, Biome, TypeScript, tsdown and Vitest. `mise run setup` installs dependencies and the Lefthook hooks. Cocogitto is available as `cog`, and the repository uses Conventional Commits. Keep author tooling and runtime requirements distinct. The decided game-build support policy is in [Platforms and game updates](plan/runtime-compatibility/platforms-and-game-updates.md).

Use the linked [documentation catalog](catalog.md) for OKF authoring and the [plan index](plan/index.md) for implementation scope.

Keep tracked Markdown files at the repository root and under `docs/` to **at most 8000 characters**. Split a file before it exceeds the limit. Run `mise run check:docs`. The check also runs in `mise run check:all` and [CI](../.github/workflows/ci.yml). It covers tracked and untracked files and skips Git-ignored ones, including local files in `.agent-workspace/`.

## Agent workspace

Use the Git-ignored `.agent-workspace/` directory at the repository root for local work in progress and session handoffs. The Geo ModForge implementation handoff is stored there as `orchestrator-handoff.md`. The design plan and agent roles live in the maintained documentation.
