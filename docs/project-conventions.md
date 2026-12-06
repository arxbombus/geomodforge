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

Use **lower camel case for source filenames, folders, functions, variables, configuration keys, command arguments and types**. Examples include `stockMarketPage.tsx`, `treasuryBadge.tsx`, `defineMod`, `stockMarketPageProps` and `balanceBn`. Keep identifiers at external boundaries in the spellings the respective tools or protocols require. Examples include `package.json`, package names such as `@geoplanetical-modkit/components` and game IDs such as `finance.stock-market`. Preserve identifiers already published to saves or the Workshop.

Use **kebab-case for Markdown filenames**, for example `engine-bridge.md` and `mod-dependencies.md`.

Use **PascalCase component bindings in JSX** with ordinary named ESM imports, for example `import { Button, InputPrimitive } from "@geoplanetical-modkit/components"` in `treasuryPage.tsx`. Render them as `<Button>` and `<InputPrimitive />`. JSX interprets lowercase tags as DOM elements. The same convention applies to local components rendered as tags. A function passed directly as a registry value can use lower camel case. See the [Solid component tutorial](https://docs.solidjs.com/tutorial/components/).

Use TypeScript for framework and mod code, TSX where the module renders Solid markup, and plain CSS or Tailwind for styles. Use folder-based JSON and editable asset formats for [authored data](plan/data.md). The build emits executable JavaScript and validated data for the game. Carry names and units through the public API. For example, `balanceBn` and `setBn(amount)` explicitly refer to billions.

The repository's starting configuration was adapted from the caplab-studio-ts tooling. The project uses pnpm **12.27.0**, Node **24.23.0** through `devEngines.runtime`, mise, Biome, TypeScript, tsdown and Vitest. `mise run setup` installs dependencies and the Lefthook hooks. Cocogitto is available as `cog`, and the repository uses Conventional Commits. Keep author tooling and runtime requirements distinct. The proposed support policy is in [Runtime and compatibility](plan/runtime-compatibility.md).

Use the linked [documentation catalog](catalog.md) for OKF authoring and the [plan index](plan/index.md) for implementation scope.

## Agent workspace

Use the Git-ignored `.agent-workspace/` directory at the repository root for local work in progress and session handoffs. The ModKit implementation handoff is stored there as `orchestrator-handoff.md`. The design plan and agent roles live in the maintained documentation.
