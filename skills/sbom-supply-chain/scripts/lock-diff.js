#!/usr/bin/env node
'use strict';

// Checks what a change does to a lockfile, before anyone installs it. Run it on every pull request.
//   node lock-diff.js --lock <lockfile> --base <branch, tag or commit> [--lookup] [--min-age <days>]
//                     [--private <name prefix>]... [--allow <type/name@version>]... [--as requirements|constraints]
// Compares with the lockfile where this branch left the base. Fails for: a locked version whose contents
// changed or whose hash is gone, a package that downloads from an unexpected place, and a new install script.
// --lookup also asks the public registry about new versions, and fails for those younger than --min-age (3 days),
// removed, or no longer published with provenance. It asks osv.dev whether any package in the lockfile was
// reported as malicious. This sends them the package names.
// --private keeps names starting with the prefix off the network. --allow accepts one reviewed version; it never
// hides changed contents or reported malware. Installs and runs nothing.
// --as reads a pip file with another name. Constraints only limit versions, so they may hold ranges.
// Exit codes: 0 nothing to stop for, 1 needs a person, 2 bad input.

const path = require('path');
const { execFileSync } = require('child_process');
const { InputError, compare, plain, show } = require('./packages.js');
const { hash, integrity, readLock } = require('./lockfiles.js');
const { address, addresses, askable, getJson, isHidden, isOwnFile, isPublic, nameOf, reported, typeOf } = require('./registry.js');

const USAGE = 'usage: lock-diff.js --lock <lockfile> --base <branch, tag or commit> [--lookup] [--min-age <days>] [--private <prefix>]... [--allow <type/name@version>]... [--as requirements|constraints]';
const DAY = 86400000;
const MAX_LOOKUPS = 300;

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

// Only addresses this change brings in are judged. `known` is what the base used anywhere.
function addressProblem(p, same, before, known, hidden) {
  const type = typeOf(p), used = before.filter((o) => o.name === p.name).flatMap(addresses).filter(Boolean), mine = new Set(used.map((a) => a.text));
  for (const url of p.urls) {
    if (same && same.urls.includes(url)) continue;
    const a = address(url, type);
    if (!a) return `installs from a file or an address this script does not understand: ${url}`;
    if (a.open && !mine.has(a.text)) return `downloads from ${a.text} without encryption`;
    if (a.registry && !isOwnFile(a, p)) return `its address is for another package or version: ${a.host}${a.file}`;
    const was = same && same.urls.map((u) => address(u, type)).find((o) => o && o.text === a.text);
    if (was && was.ref !== a.ref && (a.git || was.git)) return `same version, now from another commit of ${a.text}: ${a.ref}`;
    if (same && (p.bare || same.bare)) return `same version, now from another address, and no hash to compare: ${url}`;
    if (mine.has(a.text)) continue;
    if (isPublic(a, type) && hidden) return `is private, but downloads from the public registry ${a.host}. Anyone can publish that name there`;
    if (isPublic(a, type) && used.every((o) => isPublic(o, type))) continue;
    if (mine.size) return `now downloads from ${a.text} (before: ${[...mine].join(', ')})`;
    if (a.registry ? known.hosts.has(a.host) : known.texts.has(a.text)) continue;
    return `downloads from ${a.text}, which this project has not used before`;
  }
  if ((!same || !same.unhashed) && !hidden && p.unhashed && addresses(p).every((a) => isPublic(a, type))) return 'one of its files has no hash, so an altered copy would not be noticed';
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

const runsScript = (v) => Boolean(v && v.scripts && (v.scripts.preinstall || v.scripts.install || v.scripts.postinstall));
const MISSING = 'removed from the registry, or never on it. Removed versions are often hacked ones';

// What the public registry says about one new version: { at: publish time, hashes, problems: [], script, scriptBefore }.
async function ask(p, old, fetch) {
  const type = typeOf(p), name = encodeURIComponent(nameOf(p)), version = encodeURIComponent(p.version);
  if (type === 'npm') {
    const doc = await getJson(`https://registry.npmjs.org/${name}`, fetch);
    const v = doc && doc.versions && doc.versions[p.version];
    if (!v) return { problems: [MISSING] };
    const was = old.map((o) => doc.versions[o.version]).filter(Boolean), dist = v.dist || {}, signed = (x) => Boolean(x.dist && x.dist.attestations), problems = [];
    if (was.some(signed) && !signed(v)) problems.push('published without provenance, which the version before had. Someone may have used a stolen token');
    return { at: doc.time && doc.time[p.version], hashes: [...integrity(dist.integrity), ...(dist.shasum ? [hash('sha1', dist.shasum)] : [])], problems, script: runsScript(v), scriptBefore: was.some(runsScript) };
  }
  if (type === 'pypi') {
    const doc = await getJson(`https://pypi.org/pypi/${name}/${version}/json`, fetch), files = (doc && doc.urls) || [];
    if (!files.length) return { problems: [MISSING] };
    return { at: files.map((f) => f.upload_time_iso_8601).sort().pop(), hashes: files.filter((f) => f.digests).map((f) => hash('sha256', f.digests.sha256)), problems: files.every((f) => f.yanked) ? ['withdrawn by its author (yanked)'] : [] };
  }
  if (type === 'golang') {
    // Go's own checksum database vouches for the contents. The date is the commit's, which its author can set.
    const doc = await getJson(`https://proxy.golang.org/${nameOf(p).split('/').map((s) => encodeURIComponent(s).replace(/[A-Z]/g, (c) => `!${c.toLowerCase()}`)).join('/')}/@v/v${version}.info`, fetch);
    return doc ? { at: doc.Time, hashes: [], problems: [] } : { problems: [MISSING] };
  }
  const doc = await getJson(`https://crates.io/api/v1/crates/${name}/${version}`, fetch);
  if (!doc || !doc.version) return { problems: [MISSING] };
  return { at: doc.version.created_at, hashes: doc.version.checksum ? [hash('sha256', doc.version.checksum)] : [], problems: doc.version.yanked ? ['withdrawn by its author (yanked)'] : [] };
}

function parse(argv) {
  const opt = { allow: [], private: [], minAge: 3 };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--lookup') { opt.lookup = true; continue; }
    if (!['--lock', '--base', '--min-age', '--private', '--allow', '--as'].includes(a)) throw new InputError(`unexpected argument: ${a}`);
    const v = argv[++i];
    if (!v || v.startsWith('--')) throw new InputError(`${a} needs a value`);
    if (a === '--allow' || a === '--private') opt[a.slice(2)].push(v);
    else if (a === '--min-age') opt.minAge = Number(v);
    else opt[a.slice(2)] = v;
  }
  if (!opt.lock || !opt.base) throw new InputError(USAGE);
  if (opt.as && !['requirements', 'constraints'].includes(opt.as)) throw new InputError('--as needs requirements or constraints');
  if (!(opt.minAge >= 0)) throw new InputError('--min-age needs a number of days');
  return opt;
}

async function main(argv, { say, fetch, now }) {
  const opt = parse(argv), notes = [], odd = [], oddBefore = [], after = readLock(opt.lock, notes, odd, undefined, Boolean(opt.as)), base = baseText(opt.lock, opt.base);
  const before = base.text === null ? [] : readLock(opt.lock, [], oddBefore, base.text, Boolean(opt.as));
  say(`${plain(opt.lock)}: ${plural(after.length, 'package')}, compared with ${plain(opt.base)} (${base.commit.slice(0, 12)})`);
  if (base.text === null) say(`  There is no ${path.basename(opt.lock)} at the base, so every package counts as new, and any address other than the public registry needs a person.`);
  const altered = compare(before, after, say), old = new Map(before.map((p) => [p.key, p]));
  const stop = altered.map((p) => [p.key, 'same version, different contents. Published versions should never change']);
  for (const p of after) if (old.has(p.key) && p.bare && !old.get(p.key).bare) stop.push([p.key, 'lost its hash, so an altered copy would not be noticed']);

  const review = odd.filter((l) => !oddBefore.includes(l)).map((l) => [path.basename(opt.lock), `new line that changes what gets installed: ${l}`]);
  const inUse = before.flatMap(addresses).filter(Boolean), known = { hosts: new Set(inUse.map((a) => a.host)), texts: new Set(inUse.map((a) => a.text)) };
  const fresh = after.filter((p) => !old.has(p.key)), previous = (p) => before.filter((o) => o.name === p.name);
  const checkScript = (p, is, was) => {
    const from = previous(p);
    if (is && !was) review.push([p.key, from.length ? `runs a script on install, ${from.map((o) => o.version).join(', ')} did not` : 'new package that runs a script on install']);
  };
  for (const p of after) {
    const problem = addressProblem(p, old.get(p.key), before, known, isHidden(p, opt.private));
    if (problem) review.push([p.key, problem]);
  }
  for (const p of fresh) if (p.script !== undefined) checkScript(p, p.script, previous(p).some((o) => o.script));

  // A locked Python version may gain files, but only ones the registry has. Other packages may gain a new kind of hash.
  const gained = after.filter((p) => { const o = old.get(p.key); return o && !o.bare && !altered.includes(p) && (p.hashes.some((h) => !h.startsWith('YARN:') && /^[A-Z]/.test(h) && !o.hashes.includes(h)) || (typeOf(p) === 'pypi' && p.urls.some((u) => !o.urls.includes(u)))); });
  for (const p of gained) if (typeOf(p) === 'pypi' && (p.unhashed || !opt.lookup || !askable(p, opt.private))) review.push([p.key, 'same version, but lists files it did not list before']);

  if (opt.as !== 'constraints') for (const p of fresh) if (!p.version) review.push([p.key, 'has no exact version, so whatever is newest gets installed']);

  if (!opt.lookup) say('  Registry: NOT ASKED. Add --lookup to check for reported malware, and the age and removal of new versions.');
  else {
    // The malware list is asked about every package, not only new ones: many are reported after they were merged.
    const listed = after.filter((p) => askable(p, opt.private)), asked = [...gained, ...fresh].filter((p) => listed.includes(p)), queue = asked.slice(0, MAX_LOOKUPS);
    try {
      for (const [key, r] of await reported(listed, fetch)) if (r.malicious.length) stop.push([key, `reported as malicious: ${r.malicious.join(', ')}`]);
    } catch (e) { stop.push(['malware list', `could not be read, so known malicious packages would not be noticed: ${e.message}`]); }
    for (const p of asked.slice(MAX_LOOKUPS)) review.push([p.key, `could not be looked up: more than ${MAX_LOOKUPS} new versions at once`]);
    await Promise.all(Array.from({ length: 8 }, async () => {
      for (let p = queue.shift(); p; p = queue.shift()) {
        let r;
        try { r = await ask(p, previous(p), fetch); } catch (e) { review.push([p.key, `could not be looked up: ${e.message}`]); continue; }
        for (const problem of r.problems) review.push([p.key, problem]);
        const algs = new Set((r.hashes || []).map((h) => h.split(':')[0]));
        if (p.hashes.some((h) => algs.has(h.split(':')[0]) && !r.hashes.includes(h))) stop.push([p.key, 'its hash is not the one the registry has for this version']);
        else if (algs.size && (typeOf(p) === 'pypi' ? p.hashes.some((h) => !r.hashes.includes(h)) : p.hashes.some((h) => h.startsWith('SHA')) && !p.hashes.some((h) => algs.has(h.split(':')[0])))) review.push([p.key, 'has a kind of hash the registry does not list, so it could not be compared']);
        if (r.problems.includes(MISSING) || gained.includes(p)) continue;
        const age = (now - Date.parse(r.at)) / DAY;
        if (Number.isNaN(age)) review.push([p.key, 'could not be looked up: no publish date']);
        else if (age < opt.minAge) review.push([p.key, `published ${plural(Math.max(0, Math.floor(age)), 'day')} ago; the limit is ${opt.minAge}`]);
        if (!p.script && r.script) checkScript(p, true, r.scriptBefore);
      }
    }));
    say(`  Registry: asked about ${Math.min(asked.length, MAX_LOOKUPS)} new version(s). Malware list (OSV): asked about ${listed.length} of ${after.length} packages`);
    show('  Not looked up (private, no exact version, or a registry this script does not know)', after.filter((p) => !listed.includes(p)).map((p) => p.key), say);
    for (const p of fresh) if (!listed.includes(p) && p.version && !isHidden(p, opt.private) && !p.urls.length) review.push([p.key, 'could not be looked up']);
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
