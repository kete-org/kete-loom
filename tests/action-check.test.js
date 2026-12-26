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

test('action-check checks container digests and reads composite actions', async () => {
  assert.strictEqual((await check([`docker://alpine@sha256:${'a'.repeat(64)}`])).status, 0);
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

// Valid YAML that GitHub would run. Written after the "steps:" line.
const HIDDEN = {
  'the value on the next line': '      - uses:\n          evil/x@main\n',
  'two on one line': `      [{uses: o/r@${A}}, {uses: evil/x@main}]\n`,
  'an escaped key': '      - "\\u0075ses": evil/x@main\n',
  'a tagged key': '      - !!str uses: evil/x@main\n',
  'an explicit key': '      - ? uses\n        : evil/x@main\n',
  'a carriage return after a comment': '      # note\r      - uses: evil/x@main\n',
  'a # inside quotes': `      - {name: " # ", uses: evil/x@main}\n`,
  'a # line inside a quoted name': '      - {name: "a\n        # b", uses: evil/x@main}\n',
  'a tagged value': '      - uses: !!str evil/x@main\n',
  'a folded value': '      - uses: >-\n          evil/x@main\n',
  'a list in brackets': '      [uses: evil/x@main]\n',
  'an alias as the key': '      - name: &u uses\n        run: x\n      - *u : evil/x@main\n',
  'a false text block in a quoted string': '      [{name: "x\n       a: |\n        ", uses:\n        evil/x@main}]\n',
  'a docker image behind a false text block': '      [{name: "x\n       a: |\n        ", uses: docker://evil/x}]\n',
  'a colon on the next line': '      [{uses\n        : evil/x@main}]\n',
  'a quote after a misleading one': '      [{a: b- "x, c: "y\n       a: |\n        ", uses:\n        evil/x@main}]\n',
  'a quote inside text that goes on over lines': '      [{n|\n       ",ame: "x\n       ain}]\n      a: |\n        ", uses:\n        evil/x@main}]\n',
  'an anchor before the key': '    &k steps: [{name: "x\n       a: |\n        ", uses:\n        evil/x@main}]\n',
  'a tag before the key': '    !!str steps: [{name: "x\n       a: |\n        ", uses:\n        evil/x@main}]\n',
  'a # inside a key': '      - A#B: "x\n           a: |\n            "\n        uses:\n          evil/x@main\n',
  'an explicit key split over lines': '      [{?\n       "us\\x65s"\n       :evil/x@main}]\n',
  'an escaped key split over lines': '      [{"us\\x65s"\n       :evil/x@main}]\n',
  'an alias': '      - uses: *x\n',
  'a false text block': '      [{name: "b: |\n         c"}, {uses:\n         evil/x@main}]\n',
};
for (const [what, steps] of Object.entries(HIDDEN)) {
  test(`action-check sees an action hidden by ${what}`, async () => {
    const r = await check(`o/r@${A}\n  b:\n    steps:\n${steps}`);
    assert.strictEqual(r.status, 1, r.out);
  });
}

test('action-check does not trip over scripts, expressions or anchors', async () => {
  const r = await check(`o/r@${A}\n        if: \${{ !cancelled() }}\n      - run: |\n          echo "uses:"\n          ? what\n          "a\\n": b\n      - &s\n        uses: o/r@${A} # v1.0.0\n      - *s`);
  assert.strictEqual(r.status, 0, r.out);
});

test('action-check stops for local actions it cannot read', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kl-act-'));
  try {
    const write = (f, body) => { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), body); };
    const go = async (use) => { write('.github/workflows/ci.yml', `steps:\n  - uses: ${use}\n`); return main([dir], { say: () => {}, tags: async () => '' }); };
    write('ok/action.yml', 'runs:\n  using: composite\n');
    write('node_modules/e/action.yml', 'runs:\n  steps:\n    - uses: evil/x@main\n');
    write('real.txt', 'runs:\n  steps:\n    - uses: evil/x@main\n');
    assert.strictEqual(await go('./ok'), 0);
    assert.strictEqual(await go('./node_modules/e'), 1);
    assert.strictEqual(await go('./missing'), 1);
    assert.strictEqual(await go('./../outside'), 1);
    if (process.platform !== 'win32') {
      fs.mkdirSync(path.join(dir, 's'));
      fs.symlinkSync('../real.txt', path.join(dir, 's', 'action.yml'));
      assert.strictEqual(await go('./s'), 1);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('action-check reads reusable workflows from a .github repository, and ordinary quoting', async () => {
  const r = await check(`o/.github/.github/workflows/x.yml@${A}\n        name: Don't "stop\n      - run: echo " $X "\n      - { name: "a, b", run: 'it''s' } # "x\n      - name: "x: y" # it's`);
  assert.match(r.out, /1 use\(s\)/);
  assert.doesNotMatch(r.out, /not a form|unusual|several lines/);
  assert.strictEqual((await check(`o/..@${A}`)).status, 1);
});

test('action-check accepts the ordinary ways to write a workflow', async () => {
  const r = await check(`o/r@${A}\n        with: { a: [1, 'x, y'], "b": "c d" }\n        env:\n          'K': "a\\tb" # note\n          U: https://x.example/a#b\n      - name: long text\n          that goes on, "quoted" [here]\n        args:\n          - |\n            uses: [ "\n          - -v\n      -\n        run: >-\n          a: "b\n    strategy: {matrix: {os: [\n      a, # one\n      "b"\n    ]}}\n---\n"on": [push]`);
  assert.doesNotMatch(r.out, /unusual|several lines/);
  assert.match(r.out, /1 use\(s\)/);
});
