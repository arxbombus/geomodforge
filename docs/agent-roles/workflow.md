---

type: Reference
title: LumineKit workflow details
description: Assignment briefs, planning routes, implementation and review procedures.
status: stable
sources:

- resource: "Git b528828:docs/agent-roles.md, assignment, planning and review instructions."
- resource: "docs/agent-roles.md, current approval and delegation instructions."

---

# LumineKit workflow details

See [Agent roles](../agent-roles.md#approval-points) for plan and release approvals.

1. **Understand.** The orchestrator assembles the current scope, accepted decisions, source revisions and available authority from the handoff. Delegate missing technical investigation to the assigned Planner using [LumineKit Engineering Understand](../../.agents/skills/luminekit-engineering-understand/SKILL.md). Give each worker the controlling requirements, accessible inputs, output and write boundaries, acceptance criteria and budget. Follow [bounding the assignment](../../.agents/skills/luminekit-workflow/references/delegation.md#bound-the-assignment).

2. **Plan.** Split the program into large gates and record each as a Backlog.md milestone under `backlog/milestones/`. Keep each subgate focused on one small concern and record it as a task under `backlog/tasks/`. Installing dependencies can be its own subgate. Trivial subgates can go directly to the Implementor.

   **Arena.** Use [LumineKit Arena](../../.agents/skills/luminekit-arena/SKILL.md) for the program plan, every large-gate plan and subgate plans that require Arena. Give both Arena Planners the same neutral brief and keep their proposals independent. If a planner fails to deliver, record the gap and dispatch a fresh Arena Planner for that slot. Arena review and consolidation wait until both proposals exist. Send both proposals together to one fresh Plan Reviewer for a single comparative review. The orchestrator chooses a direction and sends both proposals, the comparative findings and the decision to the Plan Consolidator (Astra 6.2 Low). A fresh Plan Reviewer conducts the second review of every consolidated Arena plan.

   **Single Planner.** Use [LumineKit Engineering Plan](../../.agents/skills/luminekit-engineering-plan/SKILL.md) for easy subgates that need a plan. Switching an Arena plan to this route requires explicit user authorization and bypasses Arena comparison and consolidation. Send the plan to a fresh Plan Reviewer for the first review and to another fresh Plan Reviewer for the second review.

3. **Execute.** For each subgate, brief the Implementor after any required plan review is complete. Supply the accepted contracts and checks. Include the plan review disposition if a plan was reviewed. Use [LumineKit Engineering Change](../../.agents/skills/luminekit-engineering-change/SKILL.md) and take a representative unit through the full cycle before expanding concurrency. Dispatch subsequent units as their reviewed prerequisites are ready. Assign integration edits and executable checks to workers, and assign documentation changes to the Documentation agent.

4. **Review.** Send each implemented subgate to a fresh Implementation Reviewer using [LumineKit Engineering Review](../../.agents/skills/luminekit-engineering-review/SKILL.md). Route documentation changes from the Documentation agent to a fresh Docs Reviewer. A fresh Implementation Reviewer still reviews every completed subgate and may rely on the Docs Reviewer's findings when checking task acceptance for a documentation-only subgate. Return documentation findings to the original Documentation agent and send each revision to a fresh Docs Reviewer until the documentation is ready. Supply the original requirements separately from the artifact in plan, implementation and documentation reviews. Record the exact revision, findings, checks and dispositions. Return implementation findings to the original Implementor for changes and send the changed revision to a fresh Implementation Reviewer to verify affected findings and interactions. Continue each review cycle until the work at that stage is fully fleshed out and ready. Never stop a cycle early.
