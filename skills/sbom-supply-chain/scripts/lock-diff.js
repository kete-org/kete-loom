#!/usr/bin/env node
'use strict';

// Checks what a change does to a lockfile, before anyone installs it. Run it on every pull request.
//   node lock-diff.js --lock <lockfile> --base <branch, tag or commit> [--lookup] [--min-age <days>]
//                     [--private <name prefix>]... [--allow <type/name@version>]...
// Compares with the lockfile where this branch left the base. Fails for: a locked version whose contents
// changed or whose hash is gone, a package that downloads from an unexpected place, and a new install script.
// --lookup also asks the public registry (this sends it the new package names) and fails for versions that are
// younger than --min-age (3 days), removed, or no longer published with provenance.
// --private keeps names starting with the prefix off the network. --allow accepts one reviewed version; it never
// hides changed contents. Installs and runs nothing.
// Exit codes: 0 nothing to stop for, 1 needs a person, 2 bad input.

const path = require('path');
const { execFileSync } = require('child_process');
const { InputError, compare, decode, plain, readLock, show } = require('./packages.js');

const USAGE = 'usage: lock-diff.js --lock <lockfile> --base <branch, tag or commit> [--lookup] [--min-age <days>] [--private <prefix>]... [--allow <type/name@version>]...';
const DAY = 86400000;
const MAX_LOOKUPS = 300;
const PUBLIC = { npm: ['registry.npmjs.org'], pypi: ['pypi.org', 'files.pythonhosted.org'], cargo: ['github.com/rust-lang/crates.io-index', 'index.crates.io'] };
const FORGE = /^(codeload\.)?(github\.com|gitlab\.com|bitbucket\.org|codeberg\.org)$/;

const typeOf = (p) => p.name.slice(0, p.name.indexOf('/'));
const bare = (p) => p.name.slice(p.name.indexOf('/') + 1);
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

// Where a package comes from, without the parts that change with every version. Drops user names and passwords.
function place(url, type) {
  const m = String(url).replace(/^(?:git|registry|sparse)\+/, '').replace(/^git@([^:/]+):/, 'ssh://$1/').match(/^([a-z+]+):\/\/(?:[^@/]*@)?([^/?#]+)\/?([^?#]*)/i);
  if (!m) return null; // a local path
  const host = m[2].toLowerCase().replace(/^registry\.yarnpkg\.com$/, 'registry.npmjs.org'), open = /^(http|git)$/i.test(m[1]) ? 'http://' : '';
  const file = decode(m[3]), registry = type === 'npm' && file.includes('/-/');
  const rest = registry ? file.slice(0, file.indexOf('/-/')) : type === 'pypi' && !FORGE.test(host) ? '' : file.split('/').slice(0, 2).join('/').replace(/\.git$/, '');
  return { host, registry, open: Boolean(open), text: `${open}${host}${rest ? `/${rest}` : ''}` };
}
const places = (p) => (p.urls || []).map((u) => place(u, typeOf(p))).filter(Boolean);
const isPublic = (q, type) => (PUBLIC[type] || []).some((h) => (h.includes('/') ? q.text === h : q.host === h && !q.open));

function addressProblem(p, before, known) {
  const type = typeOf(p), mine = new Set(before.filter((o) => o.name === p.name).flatMap(places).map((q) => q.text));
  for (const q of places(p)) {
    if (mine.has(q.text)) continue;
    if (q.open) return `downloads from ${q.text} without encryption`;
    if (q.registry && !`/${q.text}`.endsWith(`/${bare(p)}`)) return `its address is for another package: ${q.text}`;
    if (mine.size) return `now downloads from ${q.text} (before: ${[...mine].join(', ')})`;
    if (!known || isPublic(q, type) || (q.registry ? known.hosts.has(q.host) : known.texts.has(q.text))) continue;
    return `downloads from ${q.text}, which this project has not used before`;
  }
  return null;
}

const git = (dir, args) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 28 });

function baseText(file, base) {
  const dir = path.dirname(path.resolve(file)), name = path.basename(file);
  let commit;
  try {
    if (base.startsWith('-')) throw new Error('not a commit');
    commit = git(dir, ['merge-base', git(dir, ['rev-parse', '--verify', '--quiet', '--end-of-options', `${base}^{commit}`]).trim(), 'HEAD']).trim();
  } catch {
    throw new InputError(`cannot find where this branch left ${base}. Check the name, and that git has the full history (in GitHub Actions: fetch-depth: 0).`);
  }
  return { commit, text: git(dir, ['ls-tree', '--name-only', commit, '--', `./${name}`]).trim() ? git(dir, ['show', `${commit}:./${name}`]) : null };
}

async function getJson(url, fetch) {
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetch(url, { headers: { accept: 'application/json', 'user-agent': 'lock-diff' }, signal: AbortSignal.timeout(30000) });
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } catch (e) {
      if (attempt) throw e;
    }
  }
}

const runsScript = (v) => Boolean(v && v.scripts && (v.scripts.preinstall || v.scripts.install || v.scripts.postinstall));
const MISSING = 'removed from the registry, or never on it. Removed versions are often hacked ones';

// What the public registry says about one new version: { at: publish time, problems: [] }.
async function ask(p, old, fetch) {
  const type = typeOf(p), name = encodeURIComponent(bare(p)), version = encodeURIComponent(p.version);
  if (type === 'npm') {
    const doc = await getJson(`https://registry.npmjs.org/${name}`, fetch);
    const v = doc && doc.versions && doc.versions[p.version];
    if (!v) return { problems: [MISSING] };
    const was = old.map((o) => doc.versions[o.version]).filter(Boolean), signed = (x) => Boolean(x.dist && x.dist.attestations), problems = [];
    if (was.some(signed) && !signed(v)) problems.push('published without provenance, which the version before had. Someone may have used a stolen token');
    return { at: doc.time && doc.time[p.version], problems, script: runsScript(v), scriptBefore: was.some(runsScript) };
  }
  if (type === 'pypi') {
    const doc = await getJson(`https://pypi.org/pypi/${name}/${version}/json`, fetch), files = (doc && doc.urls) || [];
    if (!files.length) return { problems: [MISSING] };
    return { at: files.map((f) => f.upload_time_iso_8601).sort().pop(), problems: files.every((f) => f.yanked) ? ['withdrawn by its author (yanked)'] : [] };
  }
  const doc = await getJson(`https://crates.io/api/v1/crates/${name}/${version}`, fetch);
  if (!doc || !doc.version) return { problems: [MISSING] };
  return { at: doc.version.created_at, problems: doc.version.yanked ? ['withdrawn by its author (yanked)'] : [] };
}

function parse(argv) {
  const opt = { allow: [], private: [], minAge: 3 };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--lookup') { opt.lookup = true; continue; }
    if (!['--lock', '--base', '--min-age', '--private', '--allow'].includes(a)) throw new InputError(`unexpected argument: ${a}`);
    const v = argv[++i];
    if (!v || v.startsWith('--')) throw new InputError(`${a} needs a value`);
    if (a === '--allow' || a === '--private') opt[a.slice(2)].push(v);
    else if (a === '--min-age') opt.minAge = Number(v);
    else opt[a.slice(2)] = v;
  }
  if (!opt.lock || !opt.base) throw new InputError(USAGE);
  if (!(opt.minAge >= 0)) throw new InputError('--min-age needs a number of days');
  return opt;
}

async function main(argv, { say, fetch, now }) {
  const opt = parse(argv), notes = [], after = readLock(opt.lock, notes), base = baseText(opt.lock, opt.base);
  const before = base.text === null ? [] : readLock(opt.lock, [], base.text);
  say(`${plain(opt.lock)}: ${plural(after.length, 'package')}, compared with ${plain(opt.base)} (${base.commit.slice(0, 12)})`);
  if (base.text === null) say(`  There is no ${path.basename(opt.lock)} at the base, so every package counts as new and addresses have nothing to compare with.`);
  const altered = compare(before, after, say), old = new Map(before.map((p) => [p.key, p]));
  const stop = altered.map((p) => [p.key, 'same version, different contents. Published versions should never change']);
  for (const p of after) if (old.has(p.key) && p.bare && !old.get(p.key).bare) stop.push([p.key, 'lost its hash, so an altered copy would not be noticed']);

  const review = [], inUse = before.flatMap(places);
  const known = base.text === null ? null : { hosts: new Set(inUse.map((q) => q.host)), texts: new Set(inUse.map((q) => q.text)) };
  const fresh = after.filter((p) => !old.has(p.key)), previous = (p) => before.filter((o) => o.name === p.name);
  const checkScript = (p, is, was) => {
    const from = previous(p);
    if (is && !was) review.push([p.key, from.length ? `runs a script on install, ${from.map((o) => o.version).join(', ')} did not` : 'new package that runs a script on install']);
  };
  for (const p of after) {
    const problem = addressProblem(p, before, known);
    if (problem) review.push([p.key, problem]);
  }
  for (const p of fresh) if (p.script !== undefined) checkScript(p, p.script, previous(p).some((o) => o.script));

  if (!opt.lookup) say('  Registry: NOT ASKED. Add --lookup to check the age of new versions and whether they were removed.');
  else {
    const type = (p) => PUBLIC[typeOf(p)] && !opt.private.some((x) => bare(p).startsWith(x) || p.name.startsWith(x)) && p.version && places(p).every((q) => isPublic(q, typeOf(p)));
    const askable = fresh.filter(type), skipped = fresh.filter((p) => !type(p)), queue = askable.slice(0, MAX_LOOKUPS);
    for (const p of askable.slice(MAX_LOOKUPS)) review.push([p.key, `could not be looked up: more than ${MAX_LOOKUPS} new versions at once`]);
    await Promise.all(Array.from({ length: 8 }, async () => {
      for (let p = queue.shift(); p; p = queue.shift()) {
        let r;
        try { r = await ask(p, previous(p), fetch); } catch (e) { review.push([p.key, `could not be looked up: ${e.message}`]); continue; }
        for (const problem of r.problems) review.push([p.key, problem]);
        if (r.problems.includes(MISSING)) continue;
        const age = (now - Date.parse(r.at)) / DAY;
        if (Number.isNaN(age)) review.push([p.key, 'could not be looked up: no publish date']);
        else if (age < opt.minAge) review.push([p.key, `published ${plural(Math.max(0, Math.floor(age)), 'day')} ago; the limit is ${opt.minAge}`]);
        if (p.script === undefined && r.script !== undefined) checkScript(p, r.script, r.scriptBefore);
      }
    }));
    say(`  Registry: asked about ${Math.min(askable.length, MAX_LOOKUPS)} new version(s)`);
    show('  Not looked up (private, no exact version, or a registry this script does not know)', skipped.map((p) => p.key), say);
  }
  for (const n of notes) say(`  Note: ${n}`);

  const accepted = review.filter(([key]) => opt.allow.includes(key));
  const open = [...stop, ...review.filter(([key]) => !opt.allow.includes(key))].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  show('Accepted with --allow', accepted.map(([key, why]) => `${key}: ${why}`), say);
  show('NEEDS A PERSON', open.map(([key, why]) => `${key}: ${why}`), say);
  say(open.length ? 'RESULT: do not install or merge until a person has looked at these' : 'RESULT: nothing to stop for in what was checked');
  return open.length ? 1 : 0;
}

module.exports = { main };

if (require.main === module) {
  main(process.argv.slice(2), { say: (l) => console.log(l), fetch: globalThis.fetch, now: Date.now() }).then((code) => { process.exitCode = code; }, (e) => {
    if (!(e instanceof InputError)) throw e;
    console.error(plain(e.message.slice(0, 200)) + (e.message === USAGE ? '' : `\n${USAGE}`));
    process.exitCode = 2;
  });
}
