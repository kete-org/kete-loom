# Confluence Cloud API details

Base URL: `https://<site>.atlassian.net/wiki`. REST API v2 lives under `/wiki/api/v2/`; a few things (CQL search, label writes) still use v1 under `/wiki/rest/api/`. Atlassian's REST reference at developer.atlassian.com is the final word; entries marked *unverified* were not confirmed against it when this was written.

## Authentication

| Caller | Header | Notes |
|---|---|---|
| Script or bot | `Authorization: Basic base64(email:api_token)` | API token from id.atlassian.com, read from the environment |
| App acting for users | `Authorization: Bearer <token>` | OAuth 2.0 (3LO); call `https://api.atlassian.com/ex/confluence/{cloudId}/wiki/...` |
| Agent | Atlassian MCP server | Sign-in handled by the host (`atlassian`, declared by this plugin) |

## Pages (v2)

| Action | Request |
|---|---|
| Read with body | `GET /wiki/api/v2/pages/{id}?body-format=storage` (or `atlas_doc_format`) |
| Create | `POST /wiki/api/v2/pages` with `spaceId`, `parentId`, `title`, `status: "current"`, `body: { representation: "storage", value }` |
| Update | `PUT /wiki/api/v2/pages/{id}` with `id`, `status`, `title`, `body`, and `version: { number: <current + 1>, message }` |
| Children | `GET /wiki/api/v2/pages/{id}/children` *(unverified path)* |
| Space by key | `GET /wiki/api/v2/spaces?keys=ENG` gives the numeric `spaceId` that create needs |

- Pages are created as published unless `status` is `draft`; a published page needs a title.
- An update with a stale version number is rejected with a conflict (typically `409`). Re-read, re-diff, ask again.
- Writing `atlas_doc_format` through v2 is not clearly documented; write `storage`.

## Search (v1, CQL)

`GET /wiki/rest/api/search?cql=<url-encoded CQL>&limit=25`

- Examples: `space = "ENG" AND type = page AND title ~ "billing"`, `label = "runbook" AND space = "OPS"`, `ancestor = 12345`.
- Only content the caller can see is returned.
- Paging: follow `_links.next` (it carries a `cursor`) until absent.

## Labels

- Read: `GET /wiki/api/v2/pages/{id}/labels` *(unverified)*.
- Add: `POST /wiki/rest/api/content/{id}/label` with `[{ "prefix": "global", "name": "billing" }]` (v1) *(unverified for current Cloud)*.

## Paging and throttling

- v2 lists use cursors: set `limit`, then follow the `Link` response header (same URL as `_links.next`) until it is absent.
- `429` responses carry `Retry-After`; wait that long, then back off exponentially. Keep writes sequential.
