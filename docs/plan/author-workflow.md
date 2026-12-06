---

type: Plan
title: Author workflow
description: Project shape, build outputs, tooling, hot reload, debugging and author-facing conventions.
status: draft
sources:

- resource: "Git b528828:docs/plan/author-workflow.md, project layout, commands and discoverability."

---

# Author workflow

The mod is an ordinary TypeScript project with typed code entry points and editable data folders. A UI-only change can consist of a manifest, a UI definition and one component. The native game hosts the UI, so the author starts from a component or editable screen and the framework handles mounting. A data-only mod can use a manifest and JSON records.

The CLI validates and compiles renderer and simulation code for their respective runtimes. During development, the game keeps the last working UI when a build or mount fails. Distribution produces one native mod folder. The treasury example defines the first end-to-end gate.

## Details

- [Project and build](author-workflow/project-and-build.md). Project layout, typed entry points, build commands and catalog discovery.
- [Development](author-workflow/development.md). Live rebuilds, debugging, local publication and failure recovery.
- [Treasury example](author-workflow/treasury-example.md). The first-gate treasury project, including its UI and worker code.
- [Native package](author-workflow/native-package.md). The distributable folder, file inventory and Workshop staging.

See the [author workflow index](author-workflow/index.md) for the detail pages.
