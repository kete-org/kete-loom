'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { main } = require(path.join(__dirname, '..', 'skills', 'sbom-supply-chain', 'scripts', 'action-check.js'));

const A = 'a'.repeat(40), B = 'b'.repeat(40), C = 'c'.repeat(40);
// An annotated tag has its own id; the commit is on the ^{} line.
const REFS = { 'o/r': [`${A}\trefs/tags/v1.0.0`, `${C}\trefs/tags/v1.1.0`, `${B}\trefs/tags/v1.1.0^{}`, `${B}\trefs/tags/v1`].join('\n') };

async function check(uses, { args = [], refs = REFS, file = '.github/workflows/ci.yml' } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kl-act-')), asked = [];
  try {
    if (file) {
      fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
      fs.writeFileSync(path.join(dir, file), `jobs:\n  a:\n    steps:\n${[].concat(uses).map((u) => `      - uses: ${u}\n`).join('')}`);
    }
    const lines = [];
    const status = await main([dir, ...args], { say: (l) => lines.push(l), tags: async (repo) => { asked.push(repo); if (!refs[repo]) throw new Error('not found'); return refs[repo]; } });
    return { status, out: lines.join('\n'), asked };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('action-check passes a commit that matches its version comment', async () => {
  for (const u of [`o/r@${A} # v1.0.0`, `o/r/sub/dir@${B} # v1.1.0`, `"o/r@${B}" # v1`, `o/r@${B}  # tag=v1.1.0`]) {
    const r = await check(u);
    assert.strictEqual(r.status, 0, u + r.out);
  }
});

test('action-check stops for an action that is not pinned to a commit', async () => {
  for (const ref of ['v1', 'main', 'a1b2c3d']) {
    const r = await check(`o/r@${ref}`);
    assert.strictEqual(r.status, 1);
    assert.match(r.out, /ci\.yml:4: o\/r@.*not pinned/);
  }
});

test('action-check stops when the version named in the comment is another commit', async () => {
  const r = await check(`o/r@${A} # v1.1.0`);
  assert.strictEqual(r.status, 1);
  assert.match(r.out, /v1\.1\.0 is bbbbbbbbbbbb.*this commit is v1\.0\.0/);
});

test('action-check stops for a commit no tag points to, and for a version that does not exist', async () => {
  const stray = await check(`o/r@${C}`);
  assert.strictEqual(stray.status, 1);
  assert.match(stray.out, /no version tag points to this commit/);
  const gone = await check(`o/r@${A} # v9.9.9`);
  assert.strictEqual(gone.status, 1);
  assert.match(gone.out, /there is no tag v9\.9\.9/);
});

test('action-check accepts a pinned commit after its major tag moved on', async () => {
  const r = await check(`o/r@${A} # v1`);
  assert.strictEqual(r.status, 0, r.out);
  assert.match(r.out, /v1 has moved/);
});

test('action-check fails when a repository cannot be read, and asks each one once', async () => {
  const r = await check([`o/gone@${A}`, `o/r@${A}`, `o/r@${B}`]);
  assert.strictEqual(r.status, 1);
  assert.match(r.out, /o\/gone@.*could not be checked/);
  assert.deepStrictEqual(r.asked.sort(), ['o/gone', 'o/r']);
});

test('action-check skips local actions, checks container digests and reads composite actions', async () => {
  assert.strictEqual((await check(['./actions/x', `docker://alpine@sha256:${'a'.repeat(64)}`])).status, 0);
  assert.strictEqual((await check('docker://alpine:3')).status, 1);
  const r = await check('o/r@v1', { file: 'actions/x/action.yml' });
  assert.strictEqual(r.status, 1);
  assert.match(r.out, /actions\/x\/action\.yml:4/);
});

test('action-check ignores commented lines and accepts one reviewed action', async () => {
  const commented = await check([`o/r@${A}\n#      - uses: o/r@main`]);
  assert.strictEqual(commented.status, 0, commented.out);
  const r = await check(`o/r@${C}`, { args: ['--allow', `o/r@${C}`] });
  assert.strictEqual(r.status, 0);
  assert.match(r.out, /accepted/i);
});

test('action-check never passes a strange name to git', async () => {
  const r = await check([`--upload-pack=x/r@${A}`, `o/r/../../x@${A}`, `../r@${A}`]);
  assert.strictEqual(r.status, 1);
  assert.deepStrictEqual(r.asked, []);
});

test('action-check refuses to pass a folder with no workflows', async () => {
  await assert.rejects(check('', { file: null }), /no workflows/i);
});
