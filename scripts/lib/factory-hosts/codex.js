'use strict';

// Codex: `codex exec`. UNTESTED: written from OpenAI's docs, read 2026-12-27; nobody has run it with a real Codex.
// It reports tokens and no dollars, so a run with a spending limit refuses this host.

const { runProcess, version, LIMITED } = require('./process');

function args({ write, model, cwd }) {
  return ['exec', '--sandbox', write ? 'workspace-write' : 'read-only', '-c', 'approval_policy="never"', '--json', '-C', cwd, ...(model ? ['-m', model] : []), '-'];
}

function read({ code, stdout, stderr, timedOut }) {
  const events = stdout.split('\n').flatMap((l) => {
    try {
      return [JSON.parse(l)];
    } catch {
      return [];
    }
  });
  const text = events.filter((e) => e.type === 'item.completed' && e.item && e.item.type === 'agent_message').map((e) => e.item.text).pop() || '';
  const failed = events.filter((e) => e.type === 'turn.failed' || e.type === 'error').pop();
  const ok = !timedOut && code === 0 && !failed && events.some((e) => e.type === 'turn.completed');
  const error = ok ? null : timedOut ? 'it ran out of time' : (failed && ((failed.error && failed.error.message) || failed.message)) || stderr.trim().slice(-500) || `exit ${code}`;
  return { ok, text, usd: null, error, limited: !ok && !timedOut && LIMITED.test(error), denied: [] };
}

module.exports = {
  name: 'codex', countsUsd: false, ownEnv: /^(?:OPENAI|CODEX)_/, projectConfig: ['.codex'],
  check: () => version('codex'),
  run: async (o) => read(await runProcess('codex', args(o), { ...o, input: o.prompt })),
  args, read,
};
