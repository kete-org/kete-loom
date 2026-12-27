'use strict';

// Kete Code: `kete job run`, which already runs unattended with a budget, a time limit and denied prompts (its
// docs/jobs.md). A job works in a worktree of its own, started from HEAD, so its commits are fetched from there.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { runProcess, version, LIMITED } = require('./process');

const git = (cwd, ...args) => execFileSync('git', ['-c', 'core.hooksPath=/dev/null', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

function spec({ write, model, usd, minutes, allow }) {
  return {
    version: 1, prompt_file: 'prompt.md', ...(model ? { model } : {}),
    policy: { version: 1, allow: [...(write ? [{ action: 'edit', resource: '*' }] : []), ...allow.map((c) => ({ action: 'shell', resource: `${c}*` }))], budget: usd, timeout: minutes },
  };
}

const REASON = { time_limit: 'it ran out of time', budget: 'it reached its spending cap' };
function read({ code, stdout, stderr, timedOut }) {
  let r = null;
  try {
    r = JSON.parse(stdout);
  } catch { /* stderr says why */ }
  const ok = Boolean(r) && !timedOut && code === 0 && r.outcome === 'completed';
  const error = ok ? null : timedOut ? 'it ran out of time' : (r && (REASON[r.outcome] || r.message || r.text || r.outcome)) || stderr.trim().slice(-500) || `exit ${code}`;
  return { ok, text: (r && r.text) || '', usd: r && Number.isFinite(r.cost_usd) ? r.cost_usd : null, error, limited: !ok && !(r && REASON[r.outcome]) && LIMITED.test(error), denied: ((r && r.denied) || []).map((d) => `${d.action} ${(d.resources || []).join(' ')}`), job: r };
}

// Brings the job's work into the story's folder and clears the job's own folder and branch away.
function collect({ job, ok }, { cwd, write }) {
  if (!job || !job.isolated || !job.worktree || !job.branch) return;
  try {
    if (!ok || !write) return;
    git(job.worktree, 'add', '-A');
    if (git(job.worktree, 'status', '--porcelain')) git(job.worktree, 'commit', '-q', '-m', 'factory: work of one session');
    const before = git(cwd, 'rev-parse', 'HEAD');
    git(cwd, 'merge', '-q', '--ff-only', job.branch);
    // The driver writes the commit, so leave the work uncommitted like the other hosts do.
    git(cwd, 'reset', '-q', '--soft', before);
  } finally {
    git(cwd, 'worktree', 'remove', '--force', job.worktree);
    git(cwd, 'branch', '-q', '-D', job.branch);
  }
}

module.exports = {
  name: 'kete', countsUsd: true, ownEnv: /^KETE_/, freshFolder: true, projectConfig: ['kete.json', 'kete.jsonc', '.kete'],
  check: () => version('kete'),
  async run(o) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kete-loom-job-'));
    try {
      fs.writeFileSync(path.join(dir, 'spec.json'), JSON.stringify(spec(o)));
      fs.writeFileSync(path.join(dir, 'prompt.md'), o.prompt);
      // The job stops itself at its time limit; ours is a little later, in case it does not.
      const out = read(await runProcess('kete', ['job', 'run', path.join(dir, 'spec.json'), '--json', ...(o.trustProjectConfig ? ['--trust-project-config'] : [])], { ...o, minutes: o.minutes + 2 }));
      collect(out, o);
      return out;
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  },
  spec, read, collect,
};
