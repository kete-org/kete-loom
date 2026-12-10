# Jira Service Management through Atlassian's MCP server

Tool names below are from Atlassian's Rovo MCP supported-tools page (developer.atlassian.com/cloud/rovo-mcp/guides/supported-tools), read in December 2026. They exist only on the v2 endpoint (`https://mcp.atlassian.com/v2/mcp`). Input schemas aren't published there: read each tool's schema in the host before calling it, and never guess parameter names.

## Access

- Permission groups: `read_jsm` and `write_jsm`, granted by an org admin. Sign-in is OAuth 2.1 or an admin-enabled API token.
- Tools marked *+Jira* below also need `read_jira` and the `read:jira:agent-interface` scope.
- Non-primary tools are found with `discover` and run through `executeRead` or `executeWrite`; use the one that matches the call.
- If a tool is missing or refused, say which group it needs. Don't reach the same change another way.

## Read (`read_jsm`), no approval needed

| Tool | Use it to |
|---|---|
| `searchJsmRequests` *+Jira* | Search and triage requests with JQL, with SLA, sentiment and resolver-plan signals |
| `getJsmRequest` | Read one request and its customer-facing state |
| `getJsmRequestActionMetadata` | Customer-visible transitions available now, and request-type field or approval metadata |
| `getJsmRequestCreationOptions` | Service desks and request types the user can create in |
| `getJsmRequestTypeFields` | Required fields, field ids and allowed values for a request type |
| `getJsmRequestResolverPlans` *+Jira* | Status, steps and runbook links of Request Resolver plans |
| `getJsmOpsAlerts` | Search or list Operations alerts, or fetch one by id or alias |
| `getJsmOpsScheduleInfo` | Schedules, and who is on call now or next |
| `getJsmOpsTeamInfo` | Operations teams and their escalation policies |
| `getJsmAgentAvailability` | Workforce Management availability of agents in a service project |

## Write (`write_jsm`), approval needed

| Tool | What the user must see first |
|---|---|
| `createJsmRequest` | Desk, request type, every field value, and who it is raised for (that person is emailed) |
| `transitionJsmRequest` | The request, its current status and the target; the customer sees the change |
| `decideJsmRequestApproval` | The request, what approving grants, and the decision. Only on the approver's instruction |
| `approveJsmRequestResolverPlans` *+Jira* | Each plan's steps; approving lets them run |
| `updateJsmOpsAlert` | The alert, the action (acknowledge, unacknowledge, close, escalate) and who gets notified |
| `setJsmAgentAvailability` | The agent and the new state; only for the user themselves unless they manage the team |

## Not covered by the server

- **Internal notes and public replies**: there is no JSM comment tool. Check whether the Jira comment tool's schema has a visibility or internal option. If it doesn't, don't post through it (a Jira comment on a JSM request may be public); write the note for the user or use REST with `"public": false`.
- **Queues**: no queue tool. Use `searchJsmRequests` with the queue's JQL, or REST `/servicedesk/{id}/queue/{queueId}/issue`.
- **SLA details**: only as signals in `searchJsmRequests`; REST `GET /request/{key}/sla` has the goals and remaining times.
- **Assets, participants, organisations**: not listed. Use REST.

## Related tools on the same server

- **Teamwork Graph** (`getTeamworkGraphContext`, `read_teamwork_graph`): accepts Compass components as an entry point, so it can say which service and team a request or alert relates to. It is an Enriched tool and uses Rovo credits (typically 1 to 10 per call); say so before using it.
- **Jira** tools (`jira-integration` references) for links, watchers and history on the underlying issue.
