---

type: Reference
title: Agent roles
description: Model assignments, delegation boundaries and LumineKit workflow for the ModKit implementation handoff.

---

# Agent roles

These assignments apply to the Geoplanetical ModKit implementation program, including the engineering design that precedes implementation. Start with the [design plan](plan/index.md) and its [implementation sequence](plan/implementation-sequence.md). The plan records product direction and prototype evidence. Use it to brief the planners and keep proposed interfaces distinct from accepted implementation contracts.

| Role                  | Model and effort                 | Responsibility                                                                                                                                                             |
| --------------------- | -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Orchestrator          | Opus 5.5 High                    | Coordinate the program, dispatch subagents, manage dependencies and review gates, inspect returned evidence, decide acceptance and report progress.                        |
| Arena Planner         | Astra 6.2 High and Sol 6.2 xHigh | Produce one independent candidate per model using the same requirements and criteria.                                                                                      |
| Planner outside Arena | Sol 6.2 xHigh                    | Investigate the assigned problem and produce a design with interfaces, work units, dependencies and observable acceptance criteria.                                        |
| Review                | Astra 6.2 Medium                 | Independently assess designs, Arena candidates, implementation revisions and returned fixes against the original requirements. Run independent verification when assigned. |
| Implementor           | Sol 6.2 Low                      | Implement the accepted design in a bounded unit, run its checks and return the actual changes and evidence. Carry out assigned fixes and integration edits.                |

## Controller-only orchestration

The orchestrator always delegates all specialist work to subagents. This includes investigation, architecture and implementation planning, Arena comparison and synthesis, code and documentation changes, review, executable verification, integration and conflict resolution. Coordination consists of setting objectives and authority, writing briefs, sequencing work, inspecting actual returned artifacts and evidence, making acceptance decisions and reporting. Independent review comes from the Review agent. Follow LumineKit's [execution assignments](../.agents/skills/luminekit-workflow/references/delegation.md#respect-execution-assignments) and [program coordination](../.agents/skills/luminekit-workflow/references/programs.md).

At dispatch, validate that the harness exposes the requested model and effort. If a required assignment is unavailable, record the gap, hold dependent work and continue eligible independent coordination. Changing an assignment requires user direction. See [selecting actual capabilities](../.agents/skills/luminekit-workflow/references/delegation.md#select-actual-capabilities).

## LumineKit workflow

Use [LumineKit Workflow](../.agents/skills/luminekit-workflow/SKILL.md) once for the overall task and use the linked specialist flow inside each assignment.

1. **Understand.** The orchestrator assembles the current scope, accepted decisions, source revisions and available authority from the handoff. Delegate missing technical investigation to the assigned Planner using [LumineKit Engineering Understand](../.agents/skills/luminekit-engineering-understand/SKILL.md). Give each worker the controlling requirements, accessible inputs, output and write boundaries, acceptance criteria and budget. Follow [bounding the assignment](../.agents/skills/luminekit-workflow/references/delegation.md#bound-the-assignment).
2. **Plan.** Use the ordinary Planner with [LumineKit Engineering Plan](../.agents/skills/luminekit-engineering-plan/SKILL.md). Use [LumineKit Arena](../.agents/skills/luminekit-arena/SKILL.md) for an explicit Arena request or a consequential unresolved choice with viable alternatives. Give both Arena Planners the same neutral brief in fresh contexts and keep their outputs independent. After both return, give a fresh Review agent the actual candidates and the agreed criteria. The orchestrator chooses the direction from the evidence, delegates any specialist synthesis and sends the combined design back for review. Record absent candidates as missing coverage.
3. **Execute.** Have the Review agent assess consequential plans before implementation relies on them. Resolve blocking findings before starting dependent work. Brief the Implementor with the accepted contracts, review disposition and checks. Use [LumineKit Engineering Change](../.agents/skills/luminekit-engineering-change/SKILL.md) and start with a representative unit before expanding concurrency. Dispatch subsequent units as their reviewed prerequisites are ready. Assign integration edits and executable checks to workers.
4. **Review.** Use a fresh Review agent and [LumineKit Engineering Review](../.agents/skills/luminekit-engineering-review/SKILL.md) for consequential designs, completed units that downstream work relies on and the integrated revision. Supply the original requirements separately from the artifact. Record the exact revision, findings, checks and dispositions. Delegate fixes to the responsible specialist and send the changed revision back for verification of affected findings and interactions.
5. **Release.** The orchestrator inspects the combined result and records what passed, what remains blocked and what authority is still needed. Delegate authorized release actions using [LumineKit Engineering Release](../.agents/skills/luminekit-engineering-release/SKILL.md). For a session handoff, use [LumineKit Continue](../.agents/skills/luminekit-continue/SKILL.md) to carry forward only unfinished state the existing plan and work records cannot reconstruct.
