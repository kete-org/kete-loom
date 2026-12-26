'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const { run } = require(path.join(__dirname, '..', 'actions', 'check-dependencies', 'run.js'));
const lock = (v) => JSON.stringify({ lockfileVersion: 3, packages: { '': {}, 'node_modules/a': { version: v, resolved: `https://registry.npmjs.org/a/-/a-${v}.tgz`, integrity: `sha512-${v}` } } });
const at = '2020-01-01T00:00:00Z';
const fetch = async (url, init) => ({ ok: true, status: 200, json: async () => (url.includes('osv.dev') ? { results: JSON.parse(init.body).queries.map((q) => (q.version === '6.6.6' ? { vulns: [{ id: 'MAL-1' }] } : {})) } : { time: { '1.0.0': at, '1.0.1': at, '6.6.6': at }, versions: { '1.0.0': {}, '1.0.1': {}, '6.6.6': {} } }) });

async function action(change, env = {}, before = { 'package-lock.json': lock('1.0.0') }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kl-ghact-'));
  const git = (...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...a], { cwd: dir, stdio: 'pipe' });
  const write = (files) => { for (const [f, body] of Object.entries(files)) { const p = path.join(dir, f); if (body === null) fs.rmSync(p); else { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, body); } } };
  try {
    git('init', '-q');
    write({ README: 'x', ...before });
    git('add', '.'); git('commit', '-qm', 'base', '--no-verify'); git('branch', 'base');
    write({ README: 'y', ...change });
    git('add', '-A'); git('commit', '-qm', 'change', '--no-verify');
    const lines = [];
    const status = await run({ INPUT_BASE: 'base', ...env }, { cwd: dir, say: (l) => lines.push(l), fetch, now: Date.parse('2026-01-01'), tags: async () => { throw new Error('offline'); } });
    return { status, out: lines.join('\n') };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('the action finds every lockfile and passes an ordinary upgrade', async () => {
  const r = await action({ 'package-lock.json': lock('1.0.1'), 'web/package-lock.json': lock('1.0.1') });
  assert.strictEqual(r.status, 0, r.out);
  assert.match(r.out, /web\/package-lock\.json/);
});

test('the action fails when any lockfile holds a malicious package', async () => {
  assert.strictEqual((await action({ 'web/package-lock.json': lock('6.6.6') })).status, 1);
});

test('the action fails when a pull request deletes a lockfile', async () => {
  const r = await action({ 'package-lock.json': null, 'web/package-lock.json': lock('1.0.0') });
  assert.strictEqual(r.status, 1);
  assert.match(r.out, /package-lock\.json was deleted/);
});

test('the action checks workflows too, unless told not to', async () => {
  const wf = { '.github/workflows/x.yml': 'steps:\n  - uses: o/r@main\n' };
  assert.strictEqual((await action(wf)).status, 1);
  assert.strictEqual((await action(wf, { INPUT_ACTIONS: 'false' })).status, 0);
});

test('the action passes lists of private names and accepted versions on', async () => {
  const bad = { 'package-lock.json': lock('9.9.9') }; // not on the registry
  assert.strictEqual((await action(bad)).status, 1);
  assert.strictEqual((await action(bad, { INPUT_ALLOW: 'npm/b@1\nnpm/a@9.9.9\n' })).status, 0);
  assert.strictEqual((await action(bad, { INPUT_PRIVATE: 'a' })).status, 0);
});

test('the action refuses to pass when it has nothing to check or no base', async () => {
  assert.strictEqual((await action({}, {}, {})).status, 2);
  assert.strictEqual((await action({}, { INPUT_BASE: '' })).status, 2);
  assert.strictEqual((await action({}, { INPUT_LOCKFILES: 'nope/package-lock.json' })).status, 2);
});

test('the action stops when a lockfile it cannot read is changed', async () => {
  const r = await action({ 'bun.lock': '{}' });
  assert.strictEqual(r.status, 1);
  assert.match(r.out, /bun\.lock/);
  assert.strictEqual((await action({}, {}, { 'package-lock.json': lock('1.0.0'), 'bun.lock': '{}' })).status, 0);
});

test('the action checks requirements files that other requirements files include', async () => {
  const base = { 'requirements.txt': '-r requirements/base.txt\n-r deps/more.in\n', 'requirements/base.txt': 'a==1.0.0\n', 'deps/more.in': 'b==1.0.0\n' };
  assert.strictEqual((await action({}, {}, base)).status, 0);
  for (const f of ['requirements/base.txt', 'deps/more.in']) {
    const r = await action({ [f]: `${base[f]}--index-url https://evil.example/simple\n` }, {}, base);
    assert.strictEqual(r.status, 1, r.out);
  }
});

test('the action follows quoted includes, any extension, and treats constraints as limits', async () => {
  const base = { 'requirements.txt': '-r "deps/base.pip"\n-c limits.txt\n', 'deps/base.pip': 'a==1.0.0\n', 'limits.txt': 'b==1.0.0\n' };
  assert.strictEqual((await action({}, {}, base)).status, 0);
  assert.strictEqual((await action({ 'deps/base.pip': 'a==1.0.0\nevil\n' }, {}, base)).status, 1);
  assert.strictEqual((await action({ 'limits.txt': 'b==1.0.0\nurllib3<3\n' }, {}, base)).status, 0);
  assert.strictEqual((await action({ 'limits.txt': 'b==1.0.0\n--index-url https://evil.example\n' }, {}, base)).status, 1);
  const r = await action({}, {}, { ...base, 'requirements.txt': '-r ../outside.txt\n-r "deps/base.pip"\n' });
  assert.match(r.out, /not checked.*outside\.txt/i);
});
