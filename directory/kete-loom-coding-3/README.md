# kete-loom-coding-3

Part of [Kete Loom](https://ketecode.ai): curated, tested skills, subagents and slash commands for coding agents. This plugin holds the coding part of the library: language and framework patterns, reviewers and build fixers.

**Agents:** ruby-reviewer, rust-build-resolver, rust-reviewer, silent-failure-hunter, spec-reviewer, swift-build-resolver, swift-reviewer, task-implementer, typescript-build-resolver, typescript-reviewer, vue-reviewer

**Commands:** /brainstorm, /build-fix, /debug, /design-ui, /dual-review, /feature-dev, /finish-branch, /fix-bug, /i18n-check, /progress, /refactor-clean, /review

This plugin is Markdown only: it runs no hooks or scripts and installs nothing. The full library, including the safety hooks and the skills that need their scripts (ai-prose-cleanup, code-scanning, design-system, linkedin-content, mtn-momo-integration, security-review, verification-loop), is installed as described at https://github.com/Kete-org/kete-loom#install.

Source: https://github.com/Kete-org/kete-loom. License: MIT.
