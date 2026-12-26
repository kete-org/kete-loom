'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync, execFileSync } = require('child_process');

const SCRIPT = path.join(__dirname, '..', 'skills', 'sbom-supply-chain', 'scripts', 'lock-diff.js');
const { main } = require(SCRIPT);

const NOW = Date.parse('2026-12-26T00:00:00Z');
const daysAgo = (n) => new Date(NOW - n * 86400000).toISOString();
const reg = (name, version, extra = {}) => ({ version, resolved: `https://registry.npmjs.org/${name}/-/${name.split('/').pop()}-${version}.tgz`, integrity: `sha512-${name}${version}`, ...extra });
const npm = (packages) => JSON.stringify({ lockfileVersion: 3, packages: { '': { name: 'demo' }, ...Object.fromEntries(Object.entries(packages).map(([n, e]) => [`node_modules/${n}`, e])) } });

const noNetwork = () => { throw new Error('the network must not be used'); };

// Commits `before`, writes `after` to the working folder and compares the two.
async function diff(before, after, { name = 'package-lock.json', args = [], fetch = noNetwork, base = 'HEAD' } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kl-lock-'));
  const git = (...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...a], { cwd: dir, stdio: 'pipe' });
  try {
    git('init', '-q');
    fs.writeFileSync(path.join(dir, before === null ? 'README' : name), before === null ? 'x' : before);
    git('add', '.');
    git('commit', '-qm', 'base', '--no-verify');
    fs.writeFileSync(path.join(dir, name), after);
    const lines = [];
    const status = await main(['--lock', path.join(dir, name), '--base', base, ...args], { say: (l) => lines.push(l), fetch, now: NOW });
    return { status, out: lines.join('\n') };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const json = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });
const OSV = 'https://api.osv.dev/v1/querybatch';
// bad: { 'npm/a@1.0.1': ['MAL-1'] }. Answers in the order asked, like the real one.
const osvAnswer = (init, bad = {}, asked = []) => json({ results: JSON.parse(init.body).queries.map((q) => { const key = `${q.package.ecosystem}/${q.package.name}@${q.version}`; asked.push(key); return bad[key] ? { vulns: bad[key].map((id) => ({ id })) } : {}; }) });
function npmRegistry(docs, seen = [], bad, asked) {
  return async (url, init) => {
    if (url === OSV) return osvAnswer(init, bad, asked);
    seen.push(url);
    const name = decodeURIComponent(url.replace('https://registry.npmjs.org/', ''));
    return docs[name] ? json(docs[name]) : json({}, 404);
  };
}
const doc = (versions) => ({ time: Object.fromEntries(Object.entries(versions).map(([v, e]) => [v, e.at])), versions: Object.fromEntries(Object.entries(versions).filter(([, e]) => !e.gone).map(([v, e]) => [v, { scripts: e.scripts || {}, dist: e.signed ? { attestations: { provenance: {} } } : {} }])) });

test('lock-diff passes and says so when the lockfile did not change', async () => {
  const lock = npm({ a: reg('a', '1.0.0') });
  const r = await diff(lock, lock);
  assert.strictEqual(r.status, 0, r.out);
  assert.match(r.out, /no packages added, removed or changed/i);
});

test('lock-diff lists new, changed and removed packages without failing', async () => {
  const r = await diff(npm({ a: reg('a', '1.0.0'), gone: reg('gone', '1.0.0') }), npm({ a: reg('a', '1.1.0'), fresh: reg('fresh', '2.0.0') }));
  assert.strictEqual(r.status, 0, r.out);
  assert.match(r.out, /new packages: 1\n\s+npm\/fresh@2\.0\.0/i);
  assert.match(r.out, /npm\/a 1\.0\.0 -> 1\.1\.0/);
  assert.match(r.out, /npm\/gone@1\.0\.0/);
  assert.match(r.out, /registry: not asked/i);
});

test('lock-diff fails when a locked version has different contents or loses its hash', async () => {
  const before = npm({ a: reg('a', '1.0.0'), b: reg('b', '1.0.0') });
  const r = await diff(before, npm({ a: reg('a', '1.0.0', { integrity: 'sha512-other' }), b: reg('b', '1.0.0', { integrity: undefined }) }));
  assert.strictEqual(r.status, 1);
  assert.match(r.out, /npm\/a@1\.0\.0: same version, different contents/);
  assert.match(r.out, /npm\/b@1\.0\.0: lost its hash/);
});

test('lock-diff sees one altered copy when a package is installed twice', async () => {
  const twice = (h) => npm({ a: reg('a', '1.0.0'), 'b/node_modules/a': reg('a', '1.0.0', { integrity: h }) });
  const r = await diff(twice('sha512-a1.0.0'), twice('sha512-evil'), { args: ['--allow', 'npm/a@1.0.0'] });
  assert.strictEqual(r.status, 1, r.out); // and --allow must not hide it
  assert.match(r.out, /npm\/a@1\.0\.0: same version, different contents/);
});

test('lock-diff fails when a package starts downloading from another place', async () => {
  const before = npm({ a: reg('a', '1.0.0') });
  for (const [entry, why] of [
    [{ a: reg('a', '1.0.1', { resolved: 'https://evil.example/a/-/a-1.0.1.tgz' }) }, /npm\/a@1\.0\.1: now downloads from evil\.example/],
    [{ a: reg('a', '1.0.1', { resolved: 'https://registry.npmjs.org/evil/-/evil-1.0.1.tgz' }) }, /npm\/a@1\.0\.1: .*registry\.npmjs\.org\/evil/],
    [{ a: reg('a', '1.0.0'), n: reg('n', '1.0.0', { resolved: 'git+ssh://git@github.com/x/n.git#abc' }) }, /npm\/n@1\.0\.0: .*github\.com\/x\/n/],
    [{ a: reg('a', '1.0.0'), n: reg('n', '1.0.0', { resolved: 'http://registry.npmjs.org/n/-/n-1.0.0.tgz' }) }, /npm\/n@1\.0\.0: .*without encryption/],
  ]) {
    const r = await diff(before, npm(entry));
    assert.strictEqual(r.status, 1, r.out);
    assert.match(r.out, why);
  }
});

test('lock-diff accepts the same git repository at a new commit, and the npm registry under Yarn\'s name', async () => {
  const at = (sha, v) => ({ g: { version: v, resolved: `git+ssh://git@github.com/x/g.git#${sha}` }, a: reg('a', '1.0.0') });
  assert.strictEqual((await diff(npm(at('abc', '1.0.0')), npm(at('def', '1.0.1')))).status, 0);
  const yarn = (host) => `# yarn lockfile v1\n\n\na@^1.0.0:\n  version "1.0.0"\n  resolved "https://${host}/a/-/a-1.0.0.tgz#aa"\n  integrity sha512-aa\n`;
  assert.strictEqual((await diff(yarn('registry.yarnpkg.com'), yarn('registry.npmjs.org'), { name: 'yarn.lock' })).status, 0);
});

test('lock-diff fails when a package gains an install script', async () => {
  const r = await diff(npm({ a: reg('a', '1.0.0') }), npm({ a: reg('a', '1.0.1', { hasInstallScript: true }), n: reg('n', '1.0.0', { hasInstallScript: true }) }));
  assert.strictEqual(r.status, 1);
  assert.match(r.out, /npm\/a@1\.0\.1: runs a script on install, 1\.0\.0 did not/);
  assert.match(r.out, /npm\/n@1\.0\.0: new package that runs a script on install/);
});

test('lock-diff --allow accepts one exact version and shows it', async () => {
  const files = [npm({ a: reg('a', '1.0.0') }), npm({ a: reg('a', '1.0.0'), n: reg('n', '1.0.0', { hasInstallScript: true }) })];
  const ok = await diff(...files, { args: ['--allow', 'npm/n@1.0.0'] });
  assert.strictEqual(ok.status, 0, ok.out);
  assert.match(ok.out, /accepted[\s\S]*npm\/n@1\.0\.0/i);
  assert.strictEqual((await diff(...files, { args: ['--allow', 'npm/n@1.0.1'] })).status, 1);
});

const HASHED = {
  'pnpm-lock.yaml': (h) => `packages:\n\n  a@1.0.0:\n    resolution: {integrity: sha512-${h}}\n\nsnapshots:\n`,
  'yarn.lock': (h) => `__metadata:\n  version: 9\n\n"a@npm:^1.0.0":\n  version: 1.0.0\n  resolution: "a@npm:1.0.0"\n  checksum: 10c0/${h}\n`,
  'uv.lock': (h) => `[[package]]\nname = "a"\nversion = "1.0.0"\nsource = { registry = "https://pypi.org/simple" }\nwheels = [\n    { url = "https://files.pythonhosted.org/packages/a.whl", hash = "sha256:${h}", size = 1 },\n]\n`,
  'poetry.lock': (h) => `[[package]]\nname = "a"\nversion = "1.0.0"\nfiles = [\n    {file = "a.whl", hash = "sha256:${h}"},\n]\n\n[metadata]\ncontent-hash = "zz"\n`,
  'Cargo.lock': (h) => `[[package]]\nname = "a"\nversion = "1.0.0"\nsource = "registry+https://github.com/rust-lang/crates.io-index"\nchecksum = "${h}"\n`,
  'go.sum': (h) => `example.com/a v1.0.0 h1:${h}=\nexample.com/a v1.0.0/go.mod h1:zz=\n`,
  'requirements.txt': (h) => `a==1.0.0 \\\n    --hash=sha256:${h}\n`,
};
for (const [name, lock] of Object.entries(HASHED)) {
  test(`lock-diff sees changed contents in ${name}`, async () => {
    assert.strictEqual((await diff(lock('aa'), lock('aa'), { name })).status, 0);
    const r = await diff(lock('aa'), lock('bb'), { name });
    assert.strictEqual(r.status, 1, r.out);
    assert.match(r.out, /a@1\.0\.0: same version, different contents/);
  });
}

test('lock-diff says when a lockfile has no hashes to compare', async () => {
  const r = await diff('a==1.0.0\n', 'a==1.0.0\n', { name: 'requirements.txt' });
  assert.strictEqual(r.status, 0);
  assert.match(r.out, /contents not compared for 1/i);
});

test('lock-diff --lookup flags versions that are too new, removed or no longer built in public', async () => {
  const before = npm(Object.fromEntries(['old', 'young', 'gone', 'signed'].map((n) => [n, reg(n, '1.0.0')])));
  const after = npm(Object.fromEntries(['old', 'young', 'gone', 'signed'].map((n) => [n, reg(n, '1.0.1')])));
  const seen = [];
  const fetch = npmRegistry({
    old: doc({ '1.0.0': { at: daysAgo(90) }, '1.0.1': { at: daysAgo(30) } }),
    young: doc({ '1.0.0': { at: daysAgo(90) }, '1.0.1': { at: daysAgo(1) } }),
    gone: doc({ '1.0.0': { at: daysAgo(90) }, '1.0.1': { at: daysAgo(30), gone: true } }), // as axios 1.14.1 looks today
    signed: doc({ '1.0.0': { at: daysAgo(90), signed: true }, '1.0.1': { at: daysAgo(30) } }),
  }, seen);
  const r = await diff(before, after, { args: ['--lookup'], fetch });
  assert.strictEqual(r.status, 1);
  assert.match(r.out, /npm\/young@1\.0\.1: published 1 day ago/);
  assert.match(r.out, /npm\/gone@1\.0\.1: .*removed from the registry/);
  assert.match(r.out, /npm\/signed@1\.0\.1: .*provenance/);
  assert.doesNotMatch(r.out, /npm\/old@1\.0\.1:/);
  assert.strictEqual(seen.length, 4);
  assert.strictEqual((await diff(npm({ young: reg('young', '1.0.0') }), npm({ young: reg('young', '1.0.1') }), { args: ['--lookup', '--min-age', '0'], fetch })).status, 0);
});

test('lock-diff --lookup reads PyPI and crates.io dates', async () => {
  const urls = [];
  const fetch = async (url, init) => { if (url === OSV) return osvAnswer(init); urls.push(url); return json(url.includes('pypi') ? { urls: [{ upload_time_iso_8601: daysAgo(1), yanked: false }] } : { version: { created_at: daysAgo(2), yanked: false } }); };
  const uv = (v) => `[[package]]\nname = "a"\nversion = "${v}"\nsource = { registry = "https://pypi.org/simple" }\n`;
  const cargo = (v) => `[[package]]\nname = "a"\nversion = "${v}"\nsource = "registry+https://github.com/rust-lang/crates.io-index"\n`;
  assert.match((await diff(uv('1.0.0'), uv('1.0.1'), { name: 'uv.lock', args: ['--lookup'], fetch })).out, /published 1 day ago/);
  assert.match((await diff(cargo('1.0.0'), cargo('1.0.1'), { name: 'Cargo.lock', args: ['--lookup'], fetch })).out, /published 2 days ago/);
  assert.deepStrictEqual(urls, ['https://pypi.org/pypi/a/1.0.1/json', 'https://crates.io/api/v1/crates/a/1.0.1']);
});

test('lock-diff --lookup fails when the registry cannot be reached', async () => {
  const r = await diff(npm({ a: reg('a', '1.0.0') }), npm({ a: reg('a', '1.0.1') }), { args: ['--lookup'], fetch: async () => { throw new Error('offline'); } });
  assert.strictEqual(r.status, 1);
  assert.match(r.out, /npm\/a@1\.0\.1: could not be looked up/);
});

test('lock-diff --lookup never sends private package names to a public registry', async () => {
  const before = npm({ a: reg('a', '1.0.0'), p: reg('p', '1.0.0', { resolved: 'https://npm.acme.test/p/-/p-1.0.0.tgz' }), '@acme/x': { version: '1.0.0' } });
  const after = npm({ a: reg('a', '1.0.1'), p: reg('p', '1.0.1', { resolved: 'https://npm.acme.test/p/-/p-1.0.1.tgz' }), '@acme/x': { version: '1.0.1' } });
  const seen = [], asked = [];
  const r = await diff(before, after, { args: ['--lookup', '--private', '@acme/'], fetch: npmRegistry({ a: doc({ '1.0.0': { at: daysAgo(90) }, '1.0.1': { at: daysAgo(30) } }) }, seen, {}, asked) });
  assert.strictEqual(r.status, 0, r.out);
  assert.deepStrictEqual(asked, ['npm/a@1.0.1']);
  assert.deepStrictEqual(seen, ['https://registry.npmjs.org/a']);
  assert.match(r.out, /not looked up .*: 2/i);
});

test('lock-diff --lookup stops for a package reported as malicious, new or already there, and --allow cannot hide it', async () => {
  const before = npm({ old: reg('old', '1.0.0'), a: reg('a', '1.0.0') }), after = npm({ old: reg('old', '1.0.0'), a: reg('a', '1.0.1') });
  const docs = { a: doc({ '1.0.0': { at: daysAgo(90) }, '1.0.1': { at: daysAgo(30) } }) };
  const r = await diff(before, after, { args: ['--lookup', '--allow', 'npm/a@1.0.1'], fetch: npmRegistry(docs, [], { 'npm/a@1.0.1': ['GHSA-x', 'MAL-2026-1'], 'npm/old@1.0.0': ['MAL-2026-2'] }) });
  assert.strictEqual(r.status, 1, r.out);
  assert.match(r.out, /npm\/a@1\.0\.1: reported as malicious: MAL-2026-1\n/);
  assert.match(r.out, /npm\/old@1\.0\.0: reported as malicious: MAL-2026-2/);
  const ordinary = await diff(before, after, { args: ['--lookup'], fetch: npmRegistry(docs, [], { 'npm/a@1.0.1': ['GHSA-x'] }) });
  assert.strictEqual(ordinary.status, 0, ordinary.out);
});

test('lock-diff --lookup fails when the malware list cannot be read in full', async () => {
  const lock = npm({ a: reg('a', '1.0.0') });
  for (const answer of [() => json({}, 500), () => json({ results: [] }), () => json({ results: [{ next_page_token: 'x' }] })]) {
    const r = await diff(lock, lock, { args: ['--lookup'], fetch: async () => answer() });
    assert.strictEqual(r.status, 1, r.out);
    assert.match(r.out, /malware list/i);
  }
});

test('lock-diff treats every package as new when the base has no lockfile', async () => {
  const r = await diff(null, npm({ a: reg('a', '1.0.0') }));
  assert.strictEqual(r.status, 0, r.out);
  assert.match(r.out, /no package-lock\.json at/i);
  assert.match(r.out, /new packages: 1/i);
});

test('lock-diff refuses bad input instead of passing', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kl-lock-'));
  try {
    fs.writeFileSync(path.join(dir, 'package-lock.json'), npm({ a: reg('a', '1.0.0') }));
    const cli = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { cwd: dir, encoding: 'utf8' });
    for (const args of [[], ['--lock', 'package-lock.json'], ['--lock', 'package-lock.json', '--base', 'HEAD'], ['--lock', 'package-lock.json', '--base', '--output=x'], ['--lock', 'package-lock.json', '--base', 'HEAD', '--min-age', 'soon'], ['--nope']]) {
      const r = cli(...args);
      assert.strictEqual(r.status, 2, `${args.join(' ')}: ${r.stdout}${r.stderr}`);
      assert.ok(!/at .*\.js:\d/.test(r.stderr), r.stderr);
    }
    assert.ok(!fs.existsSync(path.join(dir, 'x')));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('lock-diff stops when the base commit does not exist', async () => {
  await assert.rejects(diff(npm({ a: reg('a', '1.0.0') }), npm({ a: reg('a', '1.0.0') }), { base: 'no-such-branch' }), /no-such-branch.*full history/i);
});
