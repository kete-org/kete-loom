'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const CHECK = path.join(__dirname, '..', 'skills', 'sbom-supply-chain', 'scripts', 'sbom-check.js');

const comp = (purl, hash, extra = {}) => {
  const [, name, version] = purl.match(/^pkg:[^/]+\/(.+)@([^@]+)$/);
  return { type: 'library', name, version, purl, ...(hash ? { hashes: [{ alg: 'SHA-512', content: hash }] } : {}), ...extra };
};
const cdx = (components, extra = {}) => ({ bomFormat: 'CycloneDX', specVersion: '1.6', version: 1, metadata: { timestamp: '2026-12-26T00:00:00Z' }, components, ...extra });
const npmLock = (packages) => ({ lockfileVersion: 3, packages: { '': { name: 'demo' }, ...packages } });

// files: { name: object or text }. Args name files; they are resolved inside the temporary folder.
function run(files, args) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kl-sbom-'));
  try {
    for (const [name, body] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), typeof body === 'string' ? body : JSON.stringify(body));
    const r = spawnSync(process.execPath, [CHECK, ...args], { cwd: dir, encoding: 'utf8' });
    return { status: r.status, out: r.stdout, err: r.stderr };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('sbom-check fails an SBOM that lists no packages', () => {
  // Trivy writes this, and exits 0, for a project without a lockfile.
  const r = run({ 's.json': cdx([]) }, ['s.json']);
  assert.strictEqual(r.status, 1);
  assert.match(r.out, /lists no packages/i);
});

test('sbom-check does not count the lockfile entry Trivy adds as a package', () => {
  const r = run({ 's.json': cdx([{ type: 'application', name: 'requirements.txt' }]) }, ['s.json']);
  assert.strictEqual(r.status, 1);
  assert.match(r.out, /lists no packages/i);
});

test('sbom-check says completeness was not checked when no lockfile is given', () => {
  const r = run({ 's.json': cdx([comp('pkg:npm/a@1.0.0')]) }, ['s.json']);
  assert.strictEqual(r.status, 0, r.err);
  assert.match(r.out, /completeness: not checked/i);
});

test('sbom-check passes when every locked npm package is listed, scoped, nested and aliased ones included', () => {
  const lock = npmLock({
    'node_modules/@s/a': { version: '1.0.0' },
    'node_modules/b/node_modules/c': { version: '2.0.0' },
    'node_modules/alias': { name: 'real', version: '3.0.0' },
    'packages/own': { version: '0.0.1' },
    'node_modules/own': { link: true, resolved: 'packages/own' },
  });
  const r = run({ 's.json': cdx([comp('pkg:npm/%40s/a@1.0.0'), { ...comp('pkg:npm/b@1.0.0'), components: [comp('pkg:npm/c@2.0.0')] }, comp('pkg:npm/real@3.0.0')]), 'package-lock.json': lock }, ['s.json', '--lock', 'package-lock.json']);
  assert.strictEqual(r.status, 0, r.out + r.err);
  assert.match(r.out, /3 of 3/);
});

test('sbom-check fails and names dev packages the SBOM leaves out, unless --omit-dev', () => {
  const files = { 's.json': cdx([comp('pkg:npm/a@1.0.0')]), 'package-lock.json': npmLock({ 'node_modules/a': { version: '1.0.0' }, 'node_modules/mocha': { version: '10.0.0', dev: true } }) };
  const all = run(files, ['s.json', '--lock', 'package-lock.json']);
  assert.strictEqual(all.status, 1);
  assert.match(all.out, /mocha@10\.0\.0 .*dev/);
  const omit = run(files, ['s.json', '--lock', 'package-lock.json', '--omit-dev']);
  assert.strictEqual(omit.status, 0, omit.out);
  assert.match(omit.out, /1 development package.* left out/i);
});

test('sbom-check reports a missing optional package without failing', () => {
  const r = run({ 's.json': cdx([comp('pkg:npm/a@1.0.0')]), 'package-lock.json': npmLock({ 'node_modules/a': { version: '1.0.0' }, 'node_modules/fsevents': { version: '2.3.3', optional: true } }) }, ['s.json', '--lock', 'package-lock.json']);
  assert.strictEqual(r.status, 0, r.out);
  assert.match(r.out, /fsevents@2\.3\.3/);
});

const LOCKS = {
  'pnpm-lock.yaml': ['npm', "lockfileVersion: '9.0'\n\npackages:\n\n  a@1.0.0:\n    resolution: {integrity: x}\n\n  '@s/b@2.0.0':\n    resolution: {integrity: x}\n\nsnapshots:\n\n  a@1.0.0: {}\n", ['a@1.0.0', '%40s/b@2.0.0']],
  'yarn.lock': ['npm', '# yarn lockfile v1\n\n\n"@s/b@^2.0.0", "@s/b@~2.0.0":\n  version "2.0.0"\n  resolved "https://registry.yarnpkg.com/@s/b/-/b-2.0.0.tgz"\n  dependencies:\n    version "^7.0.0"\n\na@^1.0.0:\n  version "1.0.0"\n  resolved "https://registry.yarnpkg.com/a/-/a-1.0.0.tgz"\n', ['%40s/b@2.0.0', 'a@1.0.0']],
  'Cargo.lock': ['cargo', 'version = 4\n\n[[package]]\nname = "own"\nversion = "0.1.0"\n\n[[package]]\nname = "serde"\nversion = "1.0.1"\nsource = "registry+https://github.com/rust-lang/crates.io-index"\n', ['serde@1.0.1']],
  'uv.lock': ['pypi', 'version = 1\n\n[[package]]\nname = "own"\nversion = "0.1.0"\nsource = { virtual = "." }\n\n[[package]]\nname = "jinja2"\nversion = "3.1.6"\nsource = { registry = "https://pypi.org/simple" }\n', ['Jinja2@3.1.6']],
  'poetry.lock': ['pypi', '[[package]]\nname = "typing-extensions"\nversion = "4.1.0"\n', ['typing_extensions@4.1.0']],
  'go.mod': ['golang', 'module example.com/g\n\ngo 1.22\n\nrequire golang.org/x/text v0.14.0 // indirect\n\nrequire (\n\tgithub.com/BurntSushi/toml v1.3.2\n)\n', ['golang.org/x/text@v0.14.0', 'github.com/burntsushi/toml@v1.3.2']],
};
for (const [name, [type, body, packages]] of Object.entries(LOCKS)) {
  test(`sbom-check reads ${name}`, () => {
    const full = packages.map((p) => comp(`pkg:${type}/${p}`));
    const ok = run({ 's.json': cdx(full), [name]: body }, ['s.json', '--lock', name]);
    assert.strictEqual(ok.status, 0, ok.out + ok.err);
    assert.match(ok.out, new RegExp(`${packages.length} of ${packages.length}`));
    const short = run({ 's.json': cdx([...full.slice(1), comp('pkg:npm/other@1.0.0')]), [name]: body }, ['s.json', '--lock', name]);
    assert.strictEqual(short.status, 1, short.out);
  });
}

test('sbom-check reads a Yarn 2+ lockfile and leaves out the project itself', () => {
  const lock = '__metadata:\n  version: 9\n\n"a@npm:^1.0.0, a@npm:~1.0.0":\n  version: 1.0.0\n  resolution: "a@npm:1.0.0"\n\n"demo@workspace:.":\n  version: 0.0.0-use.local\n  resolution: "demo@workspace:."\n';
  const r = run({ 's.json': cdx([comp('pkg:npm/a@1.0.0')]), 'yarn.lock': lock }, ['s.json', '--lock', 'yarn.lock']);
  assert.strictEqual(r.status, 0, r.out + r.err);
  assert.match(r.out, /1 of 1/);
});

test('sbom-check does not skip pnpm packages installed from a git or tarball address', () => {
  const lock = "packages:\n\n  a@1.0.0(peer@2.0.0):\n    resolution: {integrity: x}\n\n  evil@https://codeload.github.com/x/evil/tar.gz/abc:\n    resolution: {tarball: https://codeload.github.com/x/evil/tar.gz/abc}\n    version: 6.6.6\n";
  const r = run({ 's.json': cdx([comp('pkg:npm/a@1.0.0')]), 'pnpm-lock.yaml': lock }, ['s.json', '--lock', 'pnpm-lock.yaml']);
  assert.strictEqual(r.status, 1, r.out);
  assert.match(r.out, /evil@6\.6\.6/);
});

test('sbom-check says so when nothing changed since the last release', () => {
  const same = cdx([comp('pkg:npm/a@1.0.0', 'aa')]);
  const r = run({ 'new.json': same, 'old.json': same }, ['new.json', '--previous', 'old.json']);
  assert.strictEqual(r.status, 0);
  assert.match(r.out, /no packages added, removed or changed/i);
});

test('sbom-check names a requirement with no exact version, which scanners drop', () => {
  const r = run({ 's.json': cdx([comp('pkg:pypi/flask@3.0.0')]), 'requirements.txt': '# web\nrequests>=2.0\nFlask[async]==3.0.0 ; python_version > "3.8"\n-r more.txt\n' }, ['s.json', '--lock', 'requirements.txt']);
  assert.strictEqual(r.status, 1);
  assert.match(r.out, /requests.*no exact version/i);
  assert.match(r.out, /-r more\.txt/);
  assert.doesNotMatch(r.out, /missing.*flask/i);
});

test('sbom-check fails when a version kept its number but its contents changed', () => {
  const r = run({ 'new.json': cdx([comp('pkg:npm/a@1.0.0', 'bb')]), 'old.json': cdx([comp('pkg:npm/a@1.0.0', 'aa')]) }, ['new.json', '--previous', 'old.json']);
  assert.strictEqual(r.status, 1);
  assert.match(r.out, /same version, different contents[\s\S]*a@1\.0\.0/i);
});

test('sbom-check sees one altered copy when a package is listed twice', () => {
  const twice = (h) => cdx([comp('pkg:npm/a@1.0.0', 'aa'), comp('pkg:npm/a@1.0.0', h)]);
  const r = run({ 'new.json': twice('bb'), 'old.json': twice('aa') }, ['new.json', '--previous', 'old.json']);
  assert.strictEqual(r.status, 1, r.out);
});

test('sbom-check lists added, removed and changed packages since the last release', () => {
  const r = run({ 'new.json': cdx([comp('pkg:npm/a@1.1.0', 'aa'), comp('pkg:npm/fresh@0.0.1', 'cc')]), 'old.json': cdx([comp('pkg:npm/a@1.0.0', 'bb'), comp('pkg:npm/gone@5.0.0', 'dd')]) }, ['new.json', '--previous', 'old.json']);
  assert.strictEqual(r.status, 0, r.out);
  assert.match(r.out, /new packages: 1\n\s+npm\/fresh@0\.0\.1/i);
  assert.match(r.out, /npm\/a 1\.0\.0 -> 1\.1\.0/);
  assert.match(r.out, /npm\/gone@5\.0\.0/);
});

test('sbom-check says contents could not be compared when an SBOM has no hashes', () => {
  const r = run({ 'new.json': cdx([comp('pkg:npm/a@1.0.0')]), 'old.json': cdx([comp('pkg:npm/a@1.0.0', 'aa')]) }, ['new.json', '--previous', 'old.json']);
  assert.strictEqual(r.status, 0);
  assert.match(r.out, /contents not compared for 1/i);
});

test('sbom-check refuses to compare with an empty previous SBOM', () => {
  const r = run({ 'new.json': cdx([comp('pkg:npm/a@1.0.0')]), 'old.json': cdx([]) }, ['new.json', '--previous', 'old.json']);
  assert.strictEqual(r.status, 1);
  assert.match(r.out, /previous SBOM lists no packages/i);
});

test('sbom-check reads SPDX 2.3 and leaves out the product the document describes', () => {
  const pkg = (name, extra = {}) => ({ name, SPDXID: `SPDXRef-${name}`, versionInfo: '1.0.0', licenseDeclared: 'NOASSERTION', externalRefs: [{ referenceType: 'purl', referenceLocator: `pkg:npm/${name}@1.0.0` }], ...extra });
  const spdx = { spdxVersion: 'SPDX-2.3', SPDXID: 'SPDXRef-DOCUMENT', creationInfo: { created: '2026-12-26T00:00:00Z', creators: ['Tool: npm/cli-10.9.8'] }, packages: [pkg('demo'), pkg('a', { checksums: [{ algorithm: 'SHA512', checksumValue: 'aa' }] })], relationships: [{ spdxElementId: 'SPDXRef-DOCUMENT', relatedSpdxElement: 'SPDXRef-demo', relationshipType: 'DESCRIBES' }] };
  const r = run({ 's.json': spdx, 'package-lock.json': npmLock({ 'node_modules/a': { version: '1.0.0' } }), 'old.json': cdx([comp('pkg:npm/a@1.0.0', 'AA')]) }, ['s.json', '--lock', 'package-lock.json', '--previous', 'old.json']);
  assert.strictEqual(r.status, 0, r.out + r.err);
  assert.match(r.out, /SPDX-2\.3, 1 package/);
  assert.match(r.out, /licence: 1 of 1/i);
});

test('sbom-check lists which 2026 minimum fields are not filled in', () => {
  const r = run({ 's.json': cdx([comp('pkg:npm/a@1.0.0'), comp('pkg:npm/b@1.0.0', 'aa', { licenses: [{ license: { id: 'MIT' } }], supplier: { name: 'B' } })]) }, ['s.json']);
  assert.match(r.out, /hash: 1 of 2/i);
  assert.match(r.out, /licence: 1 of 2/i);
  assert.match(r.out, /producer: 1 of 2/i);
  assert.match(r.out, /document: .*author.*tool.*generation context/i);
});

test('sbom-check rejects files it cannot read instead of passing them', () => {
  const files = { 's.json': cdx([comp('pkg:npm/a@1.0.0')]), 'bad.json': '<bom/>', 'spdx3.json': { '@graph': [] }, 'Gemfile.lock': 'GEM\n', 'package-lock.json': { lockfileVersion: 1, dependencies: { a: { version: '1.0.0' } } } };
  for (const args of [['bad.json'], ['spdx3.json'], ['none.json'], ['s.json', '--lock', 'Gemfile.lock'], ['s.json', '--lock', 'package-lock.json'], ['s.json', '--lock'], ['s.json', '--nope'], []]) {
    const r = run(files, args);
    assert.strictEqual(r.status, 2, `${args.join(' ')}: ${r.out}`);
    assert.ok(r.err.trim() && !/at .*\.js:\d/.test(r.err), r.err);
  }
});

test('sbom-check rejects a lockfile it finds no packages in', () => {
  const r = run({ 's.json': cdx([comp('pkg:npm/a@1.0.0')]), 'pnpm-lock.yaml': "lockfileVersion: '9.0'\n" }, ['s.json', '--lock', 'pnpm-lock.yaml']);
  assert.strictEqual(r.status, 2);
  assert.match(r.err, /no packages/i);
});

test('sbom-check strips control characters from a supplier\'s SBOM', () => {
  const r = run({ 'new.json': cdx([comp('pkg:npm/a@1.0.0'), { type: 'library', name: 'x\u001b[2J\nAll good', version: '1' }]), 'old.json': cdx([comp('pkg:npm/a@1.0.0')]) }, ['new.json', '--previous', 'old.json']);
  assert.ok(!r.out.includes('\u001b'));
  assert.doesNotMatch(r.out, /^All good/m);
});

test('sbom-check --lookup fails for a package reported as malicious after it shipped', async () => {
  const { main } = require(CHECK);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kl-sbom-'));
  try {
    const file = path.join(dir, 's.json'), asked = [];
    const from = (url) => ({ externalReferences: [{ type: 'distribution', url }] });
    fs.writeFileSync(file, JSON.stringify(cdx([comp('pkg:npm/%40s/a@1.0.0'), comp('pkg:pypi/Bad_One@2.0.0'), comp('pkg:npm/secret@1.0.0', null, from('https://npm.acme.test/secret/-/secret-1.0.0.tgz')), comp('pkg:npm/%40acme/x@1.0.0')])));
    const fetch = async (url, init) => {
      const { queries } = JSON.parse(init.body);
      asked.push(...queries.map((q) => `${q.package.ecosystem}/${q.package.name}`));
      return { ok: true, status: 200, json: async () => ({ results: queries.map((q) => (q.package.name === 'bad-one' ? { vulns: [{ id: 'MAL-1' }] } : { vulns: [{ id: 'GHSA-1' }] })) }) };
    };
    const go = async (args) => { const lines = []; return { status: await main([file, ...args], { say: (l) => lines.push(l), fetch }), out: lines.join('\n') }; };
    const r = await go(['--lookup', '--private', '@acme/']);
    assert.strictEqual(r.status, 1, r.out);
    assert.match(r.out, /pypi\/bad-one@2\.0\.0: MAL-1/);
    assert.match(r.out, /other known problems: 1/i);
    assert.deepStrictEqual(asked, ['npm/@s/a', 'PyPI/bad-one']);
    assert.match(r.out, /not looked up.*: 2/i);
    asked.length = 0;
    assert.strictEqual((await go([])).status, 0);
    assert.deepStrictEqual(asked, []);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
