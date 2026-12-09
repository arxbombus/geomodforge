---

type: Reference
title: Agent roles
description: Model assignments, delegation boundaries and LumineKit workflow for the Geo ModForge implementation handoff.
status: stable
sources:

- resource: "Git b528828:docs/agent-roles.md, implementation handoff and workflow instructions."

---

# Agent roles

These assignments apply to the Geo ModForge implementation program, including the engineering design that precedes implementation. Start with the [design plan](plan/index.md) and its [implementation sequence](plan/implementation-sequence.md). The plan records product direction and prototype evidence. Use it to brief the planners and keep proposed interfaces distinct from accepted implementation contracts.

| Role | Model and effort | Responsibility |
| --- | --- | --- |
| Orchestrator | Opus 5.5 High | Coordinate the program, dispatch subagents, manage dependencies and review gates, inspect returned evidence, decide acceptance and report progress. |
| Arena Planner | Astra 6.2 Medium and Sol 6.2 High | Produce one independent candidate per model using the same requirements and criteria. |
| Planner outside Arena | Sol 6.2 High | Plan less important work with interfaces, work units, dependencies and observable acceptance criteria. |
| Plan Consolidator | Astra 6.2 Low | Merge Arena candidates into one plan using the Arena review findings. |
| Plan Reviewer | Astra 6.2 Medium | Assess plans against the original requirements and run independent verification when assigned. In Arena, one fresh Plan Reviewer compares both candidates together. |
| Implementation Reviewer | Astra 6.2 Medium | Assess implementations against the original requirements and run independent verification when assigned. |
| Weak Reviewer | Sol 6.2 Medium | Review easy subgate plans and implementations when assigned by the orchestrator. |
| Implementor | Sol 6.2 Low | Implement the accepted design in a bounded unit, run its checks and return the actual changes and evidence. Carry out assigned fixes and integration edits. |
| Documentation agent | Sol 6.2 Low | Make documentation changes. |
| Docs Reviewer | Sol 6.2 Medium | Review documentation changes against the original requirements and the documentation conventions. |

## Controller-only orchestration

The orchestrator always delegates all specialist work to subagents. This includes investigation, architecture and implementation planning, Arena comparison and synthesis, code and documentation changes, review, executable verification, integration and conflict resolution. Coordination consists of setting objectives and authority, writing briefs, sequencing work, inspecting actual returned artifacts and evidence, making acceptance decisions and reporting. The orchestrator chooses strong review (Astra 6.2 Medium for plan and implementation review) or weak review (Sol 6.2 Medium) for each subgate based on risk. The Weak Reviewer fills the Plan Reviewer or Implementation Reviewer assignment for easy subgates such as installing dependencies. The single Arena comparative review always goes to the Astra 6.2 Medium Plan Reviewer. The Docs Reviewer independently reviews documentation changes. Follow LumineKit's [execution assignments](../.agents/skills/luminekit-workflow/references/delegation.md#respect-execution-assignments) and [program coordination](../.agents/skills/luminekit-workflow/references/programs.md).

At dispatch, validate that the harness exposes the requested model and effort. If a required assignment is unavailable, record the gap, hold dependent work and continue eligible independent coordination. Changing an assignment requires user direction. See [selecting actual capabilities](../.agents/skills/luminekit-workflow/references/delegation.md#select-actual-capabilities).

Dispatch a fresh subagent for every assignment. The only exceptions are returning to the original Planner to revise their plan, the original Plan Consolidator for further consolidation, the original Implementor for changes, or the original Documentation agent to address documentation review findings.

## LumineKit workflow

Use [LumineKit Workflow](../.agents/skills/luminekit-workflow/SKILL.md) once for the overall task and use the linked specialist flow inside each assignment.

- [LumineKit workflow details](agent-roles/workflow.md). Assignment briefs, planning routes, implementation and review procedures.

## Approval points

Give each reviewer the original requirements and agreed criteria. Repeat revision and review until the plan is fully fleshed out and ready. After the second review and any revisions, get the user's explicit approval of the program plan and each large-gate plan before starting dependent planning or implementation. Subgates proceed to implementation after their second review and any revisions. Get the user's approval of the reviewed subgate implementation in the Release step.

**Release.** Get the user's approval after each small-subgate implementation completes its review cycle. Once the user approves the reviewed implementation and explicitly permits the commit, the orchestrator may commit the work and mark the Backlog.md task Done. One user approval can cover both if it explicitly permits the commit. Every agent must have the user's explicit permission before committing. At the end of each large gate, delegate review of all work completed in that gate for alignment with the overall plan and compliance with the [Engineering guide](engineering.md#code-quality) code-quality bar, then get the user's approval. Then add one more small subgate to the same milestone and run it through the same cycle. Use the sanity subgate to sanity-check the combined work, verify that it still aligns with the overall plan and works with everything completed previously, and fix blocking quality findings or record them as tracked follow-ups. The orchestrator inspects the combined result and records what passed, what remains blocked and what authority is still needed. Delegate other authorized release actions using [LumineKit Engineering Release](../.agents/skills/luminekit-engineering-release/SKILL.md). For a session handoff, use [LumineKit Continue](../.agents/skills/luminekit-continue/SKILL.md) to carry forward only unfinished state the existing plan and work records cannot reconstruct.

Browse the [detail index](agent-roles/index.md).
