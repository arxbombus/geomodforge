---

type: Plan
title: Implementation sequence
description: Ordered slices, prerequisites, acceptance checks and unresolved release decisions.
status: draft
sources:

- resource: "Git b528828:docs/plan/implementation-sequence.md, slice order and prerequisites."
- resource: ".agent-workspace/arena/astra-6.2-high/implementation-sequence.md, candidate B against baseline 7348fc4."

---

# Implementation sequence

These gates are proposed backlog milestones against commit 7348fc4. Acceptance means a reviewer can reproduce the stated effect through the normal player or author entry point. Existing scratch runs establish feasibility. They do not sign off a production gate.

The plan starts with the installed engine and authoring slice (A), then qualifies the packed author CLI (G). Later gates cover composable UI, provider integration, editable data, distribution and replacement worlds. Each gate specifies prerequisites and evidence for independent review.

- [Milestone dependencies and acceptance](implementation-sequence/milestones.md) describes the entry conditions and exit evidence for A, G and B through F.

## A. Dependency-ordered work units

- [Installed runtime and treasury client](implementation-sequence/installed-runtime.md) covers A1 through A4, from the isolated compatibility specimen to native ledger commands.
- [Native lifecycle and combined verification](implementation-sequence/native-lifecycle.md) covers A5 through A7, including news, renderer reload and campaign turnover.
- [Review and release decisions](implementation-sequence/review-and-release.md) records the design decisions, review requirements and final checks for each milestone.

Browse the [detail index](implementation-sequence/index.md).
