'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const SCRIPT = path.join(__dirname, '..', 'scripts', 'recheck-releases.sh');
const TITLE = 'Bad package';
const skip = process.platform === 'win32' ? 'the script only runs on Linux in CI' : false;

// releases: { tag: package version, or null for no SBOM }. A stand-in `gh` and OSV; version 6.6.6 is malware.
function recheck(releases, { open = '', osv = 200 } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kl-recheck-'));
  try {
    for (const [tag, v] of Object.entries(releases)) if (v) fs.writeFileSync(path.join(dir, `${tag}.sbom`), JSON.stringify({ bomFormat: 'CycloneDX', specVersion: '1.5', components: [{ type: 'library', name: 'a', version: v, purl: `pkg:npm/a@${v}` }] }));
    fs.writeFileSync(path.join(dir, 'gh'), `#!/usr/bin/env bash
case "$1 $2" in
  "release list") printf '%s\\n' ${Object.keys(releases).join(' ')};;
  "release view") if [ -f "${dir}/$3.sbom" ]; then echo sbom.cdx.json; else echo other.zip; fi;;
  "release download") cp "${dir}/$3.sbom" "$7";;
  "issue list") echo "${open}";;
  "issue create") cp "$6" "${dir}/issue";;
esac
`, { mode: 0o755 });
    fs.writeFileSync(path.join(dir, 'osv.js'), `globalThis.fetch = async (u, i) => ({ ok: ${osv < 400}, status: ${osv}, json: async () => ({ results: JSON.parse(i.body).queries.map((q) => (q.version === '6.6.6' ? { vulns: [{ id: 'MAL-1' }] } : {})) }) });`);
    const r = spawnSync('bash', [SCRIPT], { encoding: 'utf8', env: { ...process.env, TITLE, PATH: `${dir}${path.delimiter}${process.env.PATH}`, NODE_OPTIONS: `--require ${path.join(dir, 'osv.js')}` } });
    const issue = path.join(dir, 'issue');
    return { status: r.status, out: r.stdout + r.stderr, issue: fs.existsSync(issue) ? fs.readFileSync(issue, 'utf8') : null };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('recheck-releases passes when nothing shipped has been reported', { skip }, () => {
  const r = recheck({ v2: '1.0.0', v1: null });
  assert.strictEqual(r.status, 0, r.out);
  assert.match(r.out, /v1: no SBOM attached/);
  assert.strictEqual(r.issue, null);
});

test('recheck-releases opens one issue naming the bad release', { skip }, () => {
  const r = recheck({ v2: '1.0.0', v1: '6.6.6' });
  assert.strictEqual(r.status, 1, r.out);
  assert.match(r.issue, /\*\*v1\*\*[\s\S]*npm\/a@6\.6\.6: MAL-1/);
  assert.doesNotMatch(r.issue, /\*\*v2\*\*/);
  assert.strictEqual(recheck({ v1: '6.6.6' }, { open: TITLE }).issue, null);
});

test('recheck-releases fails without an issue when it could not check', { skip }, () => {
  for (const r of [recheck({ v1: null }), recheck({ v1: '1.0.0' }, { osv: 500 })]) {
    assert.strictEqual(r.status, 1, r.out);
    assert.strictEqual(r.issue, null);
  }
});
