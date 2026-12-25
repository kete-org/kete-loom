'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const TEMPLATE = path.join(__dirname, '..', 'skills', 'human-setup-wizard', 'scripts', 'wizard-template.sh');
// The template is a bash script for macOS and Linux; Windows users run it in WSL.
const opts = { skip: process.platform === 'win32' ? 'bash template' : false };
const SECRET = `it-is ${'z'.repeat(12)} $HOME \\n "q" #1`;

function project({ git = false, env } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kl-wizard-'));
  if (git) spawnSync('git', ['init', '-q'], { cwd: dir });
  if (env !== undefined) fs.writeFileSync(path.join(dir, '.env'), env);
  return dir;
}

function wizard(cwd, input = '', args = []) {
  return spawnSync('bash', [TEMPLATE, ...args], { cwd, input, encoding: 'utf8', timeout: 20000 });
}

const envOf = (dir) => fs.readFileSync(path.join(dir, '.env'), 'utf8');

test('setup wizard stores the answers, keeps other lines and never prints the secret', opts, () => {
  const dir = project({ env: '# mine\nEXAMPLE_API_KEY=\nOTHER=1\n' });
  const r = wizard(dir, `\n${SECRET}\neu-west-1\n`);
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  assert.strictEqual(envOf(dir), `# mine\nEXAMPLE_API_KEY='${SECRET}'\nOTHER=1\nEXAMPLE_REGION=eu-west-1\n`);
  assert.ok(!(r.stdout + r.stderr).includes('zzzz'), 'the secret was printed');
  assert.strictEqual(fs.statSync(path.join(dir, '.env')).mode & 0o077, 0, 'readable by others');
});

test('setup wizard skips what is already done when run again', opts, () => {
  const dir = project({ env: 'EXAMPLE_API_KEY=abc\nEXAMPLE_REGION=eu-west-1\n' });
  const r = wizard(dir);
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /already done/);
  assert.strictEqual(envOf(dir), 'EXAMPLE_API_KEY=abc\nEXAMPLE_REGION=eu-west-1\n');
});

test('setup wizard --check changes nothing and fails while a step is missing', opts, () => {
  const dir = project();
  const r = wizard(dir, '', ['--check']);
  assert.strictEqual(r.status, 1);
  assert.match(r.stdout, /missing/);
  assert.deepStrictEqual(fs.readdirSync(dir), []);
});

test('setup wizard refuses to write secrets to a file git would commit', opts, () => {
  const dir = project({ git: true });
  const r = wizard(dir, `\n${SECRET}\neu-west-1\n`);
  assert.notStrictEqual(r.status, 0);
  assert.match(r.stderr, /not ignored by git/);
  assert.ok(!fs.existsSync(path.join(dir, '.env')));
  fs.writeFileSync(path.join(dir, '.gitignore'), '.env\n');
  assert.strictEqual(wizard(dir, `\n${SECRET}\neu-west-1\n`).status, 0);
});

test('setup wizard rejects an invalid value and stops when input ends', opts, () => {
  const dir = project();
  const r = wizard(dir, '\nkey\nnot a region\n');
  assert.notStrictEqual(r.status, 0);
  assert.match(r.stderr, /doesn't look right/);
  assert.strictEqual(envOf(dir), 'EXAMPLE_API_KEY=key\n');
  assert.deepStrictEqual(fs.readdirSync(dir), ['.env'], 'left a temporary file behind');
});
