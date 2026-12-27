# Jira Cloud and Azure Boards

Tested against an imitation of both APIs, not yet against a live site. Try it in a scratch project first.

## Sign-in

From the environment only. Never ask for a token in the chat, and never write one to a file.

| Tracker | Variables |
|---|---|
| Jira Cloud | `JIRA_SITE` (the name before `.atlassian.net`), `JIRA_EMAIL`, `JIRA_API_TOKEN` |
| Azure Boards | `AZURE_DEVOPS_ORG`, and `AZURE_DEVOPS_TOKEN` (an Entra ID token) or `AZURE_DEVOPS_EXT_PAT` (scope: work items, read and write; wiki too if it publishes there) |
| Confluence Cloud | the three Jira variables |

Jira Data Center and Azure DevOps Server are not supported. Use an account made for this, with access to this project only.

## How things map

| Work item | Jira | Azure Boards |
|---|---|---|
| epic, story | the project's epic type; Story, else Task | the process's own Epic and backlog type (User Story, Product Backlog Item, Requirement, Issue) |
| key | `ABC-12` | `AB-12` for work item 12 |
| parent, depends on | parent, "is blocked by" | Parent, Predecessor |
| criteria | "Acceptance criteria" heading in the description | the Acceptance Criteria field, or that heading if the type has none |
| priority | label `priority:must`, `priority:should` or `priority:could`; without one, Highest and High are must, Medium should, the rest could | the same tag; without one, 1 is must, 2 should, the rest could |
| size, requirements | labels `size:S`, `req:AUTH-01` | the same as tags |
| identity | label `kete-id:<external key>`; don't remove it, or a second `create` makes a copy | the same as a tag |

Stories go directly under the epic; Azure's Feature level is not used.

## Status

The script picks a status by its category, never by a fixed name, and only takes a step the workflow offers from where the item is. If the project has no status for a review, the item stays in progress with the label `kete-in-review`. If a step is missing, it says so and changes nothing; a person moves the item or changes the workflow.

Cancelled means a done status or resolution named like "Cancelled", "Won't do" or "Rejected" in Jira, and the Removed state in Azure Boards. A process without a Removed state cannot show a cancelled story; `park` it in the factory instead.

## Limits

- Jira has no conditional write. The script compares the time of the last change right before it writes, so a change in the same second can be missed.
- Jira's search lags a little. Straight after `create`, `list` may miss the newest items for a few seconds.
