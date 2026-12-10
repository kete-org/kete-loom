# Trello through Atlassian's Trello MCP server

Atlassian publishes an official Trello MCP server (github.com/atlassian/trello-mcp-server). The facts below are from its README, its bundled `trello-use` skill and the Trello support page "Connect Trello to AI assistants with Trello MCP", read in December 2026. The tool list is partial: read the live tool schemas in the host before each call.

## Connection

- Endpoint `https://mcp.trello.com/v1`, HTTP transport, OAuth 2.0 sign-in from the AI client. API tokens are not accepted for MCP connections.
- On the consent screen the user picks the workspace(s) and the permissions: **Read** (view), **Write** (create and update) and **Search**. A permission not granted at sign-in needs a disconnect and reconnect.
- Actions follow the user's own Trello permissions on each board.
- Sources disagree on whether one connection covers one workspace or several. If a board the user names isn't visible, ask whether its workspace was selected at sign-in.
- Enterprise admins can turn the `read_trello` and `write_trello` permissions off in Atlassian Administration. If a tool is refused, say which permission it needs; don't look for another way in.

## Conventions

- Tools are action-dispatched: one tool per object and direction, with `action` choosing the operation. Fields an action doesn't use are rejected.
- Ids are ARIs, for example `ari:cloud:trello::card/workspace/<workspaceObjectId>/<cardObjectId>`. Get them from a read tool; never build one.
- Dates are UTC ISO 8601. Read the user's time zone with `trelloReadMember` (`get_me`, `prefs.timezone`) before turning "Friday" into a due date.
- Lists and cards are ordered with `pos`.
- Collections page with a `cursor`; keep going while `hasNextPage` (or `hasMore`) is true.

## Known tools

| Tool | Actions seen | Use it to |
|---|---|---|
| `trelloReadMember` | `get_me` | Who is signed in, and their time zone |
| `trelloReadBoard` | `get` (accepts a board URL), `list`, `list_by_workspace`, `list_labels` | Find boards and their labels |
| `trelloWriteBoard` | read the schema | Change a board |
| `trelloReadList` | `list_by_board` | The board's columns |
| `trelloWriteList` | `create` | Add a column |
| `trelloReadCard` | `get` (accepts a card URL), `list_by_list`, `list_comments` | Read cards; comments only when the action is advertised |
| `trelloWriteCard` | `create`, `update` | Create, move (change list), edit, archive |
| `trelloReadChecklist` | `list_by_card` | Read checklists and item states |
| `trelloWriteChecklist` | read the schema | Add checklists and tick items |
| `trelloReadInbox`, `trelloWriteInbox` | `create`, `update` on write | The user's personal Inbox cards |
| `trelloReadPlanner`, `trelloWritePlanner` | `get` on read | Calendar events (focus time needs Premium or Enterprise) |
| `trelloSearch` | search, with `due:` qualifiers | Find cards and boards |

The support page also lists comments, web-URL attachments (no local upload) and custom fields (Standard plan and above) as supported; their action names weren't published. Check the live schema.

## What it can't do

- Delete anything permanently. Archive cards and lists instead.
- Upload local files as attachments.
- Reach workspaces not chosen at sign-in. Inbox and Planner may be disabled for workspaces the user's organisation doesn't own; boards and cards there still work.

## Approval levels

| Level | Calls | Rule |
|---|---|---|
| Read | `trelloRead*`, `trelloSearch` | No approval needed |
| Write | `trelloWrite*` | Show the board, card and exact change; apply only after the user agrees |
| Archive | `trelloWriteCard` or a list update that archives | Only when asked. Say what will disappear from the board and that it can be restored from the archive |
