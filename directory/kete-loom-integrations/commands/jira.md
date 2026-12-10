---
description: "Work with Jira from the agent: find, read, create or update issues, epics and their user stories, sprints, releases, worklogs and links, asking before any change."
argument-hint: "<what to do in Jira>"
---

Use the `jira-integration` skill if it is available; it covers authentication, JQL, transitions and custom fields. Otherwise use the Atlassian MCP server (`atlassian`, declared by this plugin) or the Jira Cloud REST API.

- Reading and searching need no approval: run the JQL, and show results as key, summary, status and assignee.
- Creating issues, commenting, transitioning or editing fields: show exactly what will change and **apply it only after the user agrees**.
- Everything else Jira does through the Atlassian MCP server (sprints, releases, worklogs, comments, attachments, watchers, remote links, boards, filters) follows the Atlassian MCP tool reference in that skill. Deletes and project, workflow or screen changes happen only when the user asks for that exact change, and their admin has enabled them.
- Epics and user stories: write the stories with the `user-story-writing` skill, create the epic first, then each story with the epic as its `parent`, and finish by searching `parent = <epic key>` to show they are all linked. For many stories from one epic, use `/epic-decompose`.
- Never put credentials in commands or files; read them from the environment or the MCP server's sign-in.

Request: $ARGUMENTS
