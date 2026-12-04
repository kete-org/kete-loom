# Security policy

## Supported versions

Security fixes go into the latest minor release of `@ketecode/loom`. Update with `npx @ketecode/loom@latest update`.

## Reporting a vulnerability

Report privately through [GitHub security advisories](https://github.com/kete-org/kete-loom/security/advisories/new), or email support@ketecode.ai. Please don't open a public issue. Include the version, the host (Claude Code, Codex, Cursor...), and the steps or command that show the problem.

We aim to acknowledge a report within three working days and to say what we'll do within ten.

## In scope

- The installer (`bin/`, `scripts/lib/`): anything that writes outside the folders it says it will, overwrites a user's config, or runs something it shouldn't.
- The hook runtime and hooks (`hooks/`): a crash or hang that blocks every tool call, or a command that a hook says it blocks but lets through in an ordinary form.
- Skill scripts (`skills/*/scripts/`): writing or sending data when the skill says it is read-only.
- MCP configs (`mcp/`): an entry that points somewhere other than the vendor's documented server.
- Skill, agent or command text that tells an agent to leak secrets or skip the user's approval.

## What the hooks are, and aren't

The blocking hooks (`block-dangerous-commands`, `block-secret-reads`, `block-no-verify` and the rest) are seatbelts against an agent's mistakes. They read command text, so unusual quoting or a command built at run time can get past them. They are not a sandbox and not a security boundary. Use your host's permission settings and an isolated environment for untrusted work. Bypasses of everyday command forms are still bugs worth reporting; a bypass that needs deliberate obfuscation usually isn't.
