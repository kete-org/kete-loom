'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');

test('the factory profile installs everything a run needs, and the engine starts from there', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'kl-profile-'));
  const project = fs.mkdtempSync(path.join(os.tmpdir(), 'kl-profile-app-'));
  execFileSync(process.execPath, [path.join(ROOT, 'bin', 'kete-loom.js'), 'install', '--profile', 'factory', '--home', home, '--target', 'claude'], { cwd: project, encoding: 'utf8', env: { ...process.env, KETE_LOOM_STATE_DIR: path.join(home, 'state') } });
  const has = (...p) => assert.ok(fs.existsSync(path.join(home, '.claude', ...p)), p.join('/'));
  for (const s of ['software-factory', 'story-delivery', 'brief-intake', 'work-item-tracking', 'verification-loop', 'tdd-workflow', 'code-scanning']) has('skills', s, 'SKILL.md');
  for (const a of ['product-owner', 'planner', 'plan-checker', 'acceptance-author', 'task-implementer', 'spec-reviewer', 'code-reviewer', 'security-reviewer', 'integration-engineer', 'product-evaluator']) has('agents', `${a}.md`);
  for (const c of ['factory', 'work-on']) has('commands', `${c}.md`);
  assert.match(fs.readFileSync(path.join(home, '.claude', 'settings.json'), 'utf8'), /guard-factory-state[\s\S]*guard-factory-remote|guard-factory-remote[\s\S]*guard-factory-state/);
  assert.match(execFileSync(process.execPath, [path.join(home, '.claude', 'skills', 'software-factory', 'scripts', 'factory.js'), 'help'], { encoding: 'utf8' }), /integrate <story>/);
});

test('links in the factory guide and its issue specs lead somewhere', () => {
  for (const file of ['docs/FACTORY.md', 'docs/testing/factory-benchmark.md', ...fs.readdirSync(path.join(ROOT, 'docs/platform-issues')).map((f) => `docs/platform-issues/${f}`)]) {
    for (const [, to] of fs.readFileSync(path.join(ROOT, file), 'utf8').matchAll(/\]\((?!https?:)([^)#]+)/g)) assert.ok(fs.existsSync(path.join(ROOT, path.dirname(file), to)), `${file}: ${to}`);
  }
});
