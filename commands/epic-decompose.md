---
name: epic-decompose
description: Break a feature or epic into small, independently shippable issues with acceptance criteria, and create them in GitHub, Jira, Azure DevOps, Linear, Trello or a Markdown backlog in the repository after approval.
license: MIT
metadata:
  kete-loom/version: "0.3.0"
  kete-loom/category: docs
  kete-loom/risk: network
  kete-loom/argument-hint: "<epic or feature>"
  kete-loom/owner: "Kete-org"
---

Break the epic below into issues that can each be built, reviewed and shipped on their own.

1. Understand the goal. If there is a PRD or spec, read it; if not, ask for the outcome and the constraints, or use the `prd-writing` skill to draft one first.
2. Use the `estimation-and-scoping` skill to cut it into vertical slices (each one delivers something usable), smallest valuable slice first. Note dependencies and spikes for unknowns. If a small clean-up would make the rest easier, make it the first issue. The exception to vertical slices is one mechanical change with a very wide reach (renaming a column or a shared type): add the new form beside the old, move callers in batches that each keep CI green, then remove the old form, each step its own issue blocked by the one before.
3. For each issue write a title, the why, acceptance criteria, dependencies, and a size (S, M, L). Use the `user-story-writing` skill for issues that deliver something to a user: story form, Given/When/Then criteria, INVEST. Show the full list and ask for changes.
4. Settle the epic itself: ask whether it already exists in the tracker (and its key or link), or show it as the first item to create, with its title and the goal from step 1.
5. **After the user approves**, create them in the tracker the project uses. If it has none, or `.planning/backlog/` exists, use the `work-item-tracking` skill: write the items file, run its `create`, then its `check`; with a `.planning/REQUIREMENTS.md`, also run `coverage`. Otherwise use the matching skill: `github-api-automation` (or the `gh` CLI), `jira-integration`, `azure-devops-integration`, `linear-integration` or `trello-integration` (or the tracker's configured MCP server). Create the epic first, then each issue as its child:
   - Jira: the `parent` field set to the epic's key (not the deprecated Epic Link field); stories as the Story type, or the project's level-0 type if it has no Story.
   - Azure DevOps: a parent link to the Epic or Feature work item.
   - GitHub: a sub-issue of the epic issue, or a task list in it.
   - Linear: the project, or the parent issue.
   - Trello: no parent field; use the team's convention (an epic card whose checklist links each child card, or an epic label), asking which if unknown.
   Then add the dependencies as tracker links (Jira: a Blocks issue link). Never create issues before approval.
6. Check that every issue is under the epic (in Jira, search `parent = <epic key>`), then report the epic and the created issue links.

Epic: $ARGUMENTS
