---

type: Plan
title: Author workflow
description: Project shape, build outputs, tooling, hot reload, debugging and author-facing conventions.
status: draft
sources:

- resource: "Git b528828:docs/plan/author-workflow.md, project layout, commands and discoverability."

---

# Author workflow

The author works in an ordinary TypeScript project and consumes the named SDK root. Gate A builds one native folder with a named page and the runtime-owned canonical worker recipe. One compiler serves both native-folder builds and complete paired UI generations. Failed builds and rejected loads preserve the last acknowledged page. The native manager handles activation, and main owns separate renderer approval and revocable local pairing.

The treasury example and an independently compiled second panel exercise the first gate. The detail pages retain earlier workflow proposals. Use the [implementation sequence](implementation-sequence.md) for current scope, including authored worker roles at D, editable content at E and native publication at F.

Mods target the public SDK. At Gate B, Geo ModForge regenerates bindings for the latest Steam build on the qualified platform. The same compiled mod works after the framework update unless the public API changes or the game removes the underlying feature. See [Platforms and game updates](runtime-compatibility/platforms-and-game-updates.md).

## Details

- [Project and build](author-workflow/project-and-build.md). Project layout, typed entry points, build commands and catalog discovery.
- [Development](author-workflow/development.md). Live rebuilds, debugging, local publication and failure recovery.
- [Treasury example](author-workflow/treasury-example.md). Earlier treasury example with proposed UI and worker code.
- [Native package](author-workflow/native-package.md). The distributable folder, file inventory and Workshop staging.

See the [author workflow index](author-workflow/index.md) for the detail pages.
