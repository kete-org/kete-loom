'use strict';

// Claude Code: `claude -p`. Flags and settings from code.claude.com/docs (headless, permissions, sandboxing), read
// 2026-12-27. The shell runs in Claude Code's sandbox, which has to start, and cannot write to the git folder.

const path = require('path');
const { runProcess, version, LIMITED } = require('./process');

// The sandbox hides the home folder, and nvm and the like keep Node there. Not the whole prefix: that can be ~/.local.
// shortcut: Node only; add a setting when a project needs another toolchain from the home folder.
const NODE = [path.dirname(process.execPath), path.join(path.dirname(process.execPath), '..', 'lib', 'node_modules')];

function args({ write, model, usd, allow, domains, gitDir, hide = [] }) {
  const settings = {
    sandbox: {
      enabled: true, failIfUnavailable: true, allowUnsandboxedCommands: false, autoAllowBashIfSandboxed: true,
      filesystem: { denyWrite: [gitDir], denyRead: hide, allowRead: NODE },
      network: { allowedDomains: domains, strictAllowlist: true, allowLocalBinding: true },
    },
    permissions: { blockWritesOutsideWorkingDirectories: true, blockReadsOutsideWorkingDirectories: true },
  };
  const tools = ['Read', 'Glob', 'Grep', 'Agent', ...(write ? ['Edit', 'Write'] : []), ...allow.flatMap((c) => [`Bash(${c})`, `Bash(${c} *)`])];
  return [
    '-p', '--output-format', 'json', '--no-session-persistence', '--permission-mode', 'dontAsk', '--allowedTools', tools.join(','),
    '--disallowedTools', ['WebFetch', 'WebSearch', ...(write ? [] : ['Edit', 'Write', 'NotebookEdit'])].join(','),
    '--max-turns', '200', '--max-budget-usd', String(usd), '--setting-sources', 'user', '--strict-mcp-config', '--settings', JSON.stringify(settings),
    ...(model ? ['--model', model] : []),
  ];
}

function read({ code, stdout, stderr, timedOut }) {
  let r = null;
  try {
    r = JSON.parse(stdout);
  } catch { /* it stopped before it could answer; stderr says why */ }
  // `subtype` can say "success" when an API error ended the run, so `is_error` decides.
  const ok = Boolean(r) && !timedOut && code === 0 && r.is_error === false && r.subtype === 'success';
  const text = r && typeof r.result === 'string' ? r.result : '';
  const error = ok ? null : timedOut ? 'it ran out of time' : text || (r && r.subtype) || stderr.trim().slice(-500) || `exit ${code}`;
  return { ok, text, usd: r && Number.isFinite(r.total_cost_usd) ? r.total_cost_usd : null, error, limited: !ok && !timedOut && LIMITED.test(error), denied: ((r && r.permission_denials) || []).map((d) => `${d.tool_name} ${JSON.stringify(d.tool_input || {}).slice(0, 120)}`) };
}

module.exports = {
  name: 'claude', countsUsd: true, ownEnv: /^(?:ANTHROPIC|CLAUDE)_/, projectConfig: ['.claude/settings.json', '.claude/settings.local.json', '.mcp.json'],
  check: () => version('claude'),
  run: async (o) => read(await runProcess('claude', args(o), { ...o, input: o.prompt })),
  args, read,
};
