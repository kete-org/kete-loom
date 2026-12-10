# Bitbucket through Atlassian's MCP server

Tool names below are from Atlassian's Rovo MCP supported-tools page (developer.atlassian.com/cloud/rovo-mcp/guides/supported-tools), read in December 2026, including the 30 November 2026 additions. Input schemas aren't published there: read each tool's schema in the host before calling it, and never guess parameter names.

## Access

- Endpoint `https://mcp.atlassian.com/v2/mcp`. Bitbucket tools need the Bitbucket workspace to be linked to the user's Atlassian organisation; unlinked workspaces don't appear at sign-in.
- Permission groups `read_bitbucket` and `write_bitbucket`, granted by an org admin.
- Non-primary tools are found with `discover` and run through `executeRead` or `executeWrite`; use the one that matches the call.
- Bitbucket also documents its own Bitbucket Cloud MCP server, with an older tool set (`getPullRequests`, `analyzePipelineStepFailure` and others). Use whichever the host has; the approval rules are the same.

## Read (`read_bitbucket`), no approval needed

| Area | Tools |
|---|---|
| Workspaces and projects | `listBitbucketWorkspaces`, `getBitbucketWorkspace`, `listBitbucketWorkspaceProjects` |
| Repositories | `listBitbucketRepositories`, `getBitbucketRepository`, `getBitbucketRepoDefaultReviewers`, `getBitbucketRepoFileContent`, `getBitbucketRepoBranch` |
| Commits and reports | `listBitbucketRepoCommits`, `getBitbucketRepoCommit`, `listBitbucketRepoCommitPullRequests`, `listBitbucketRepoCommitReports`, `getBitbucketRepoCommitReport`, `getBitbucketRepoCommitReportAnnotations` |
| Pull requests | `listBitbucketWorkspacePullRequests`, `listMyBitbucketPullRequests`, `listBitbucketRepoPullRequests`, `getBitbucketRepoPullRequest`, `getBitbucketRepoPullRequestDiff`, `listBitbucketRepoPullRequestComments`, `listBitbucketRepoPullRequestTasks` |
| Pipelines | `listBitbucketRepoPipelines`, `getBitbucketRepoPipeline`, `listBitbucketRepoPipelineSteps`, `getBitbucketRepoPipelineStep`, `getBitbucketRepoPipelineStepLog`, `listBitbucketRepoPipelineStepTestCases` |
| Deployments | `listBitbucketRepoDeployments`, `getBitbucketRepoDeployment`, `listBitbucketRepoEnvironments`, `getBitbucketRepoEnvironment` |

Commit reports and annotations are where code-scanning and test tools post results; read them before saying a PR is clean.

## Write (`write_bitbucket`), approval needed

| Tool | What the user must see first |
|---|---|
| `createBitbucketRepoPullRequest` | Title, description, source and destination branches, reviewers |
| `updateBitbucketRepoPullRequest` | The fields that change, old and new |
| `addBitbucketRepoPullRequestComment`, `updateBitbucketRepoPullRequestComment` | The exact text, and the file and line for an inline comment |
| `resolveBitbucketRepoPullRequestComment`, `reopenBitbucketRepoPullRequestComment` | Which thread, and why |
| `createBitbucketRepoPullRequestTask`, `setBitbucketRepoPullRequestTaskState` | The task text or the new state |
| `approveBitbucketRepoPullRequest`, `requestChangesOnBitbucketRepoPullRequest` | The PR; only when the user is the reviewer and says so |
| `mergeBitbucketRepoPullRequest` | Approvals, open tasks, build status and the merge strategy. Only on an explicit request for that PR |
| `declineBitbucketRepoPullRequest` | The PR; it closes for everyone. Only on an explicit request |
| `createBitbucketRepoBranch` | Branch name and the commit it starts from |
| `createBitbucketRepoCommit` | Branch, files and message. Prefer a local commit and push, so hooks and signing apply |
| `runBitbucketRepoPipeline` | Target branch or commit, the pipeline, and whether it deploys |

## Not on the server

Build status writes, diffstat, branch restrictions, webhooks and repository settings. Use REST, or tell the user what to change in Bitbucket's settings.
