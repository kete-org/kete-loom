'use strict';

// Shared by sbom-check.js and lock-diff.js: package names, lockfile readers and the comparison of two lists.
// A package is { name, version, key, hashes: ['ALG:value'], urls: [], bare, dev, optional, script, loose }.
// `bare` means at least one copy has no hash. `script` is undefined when the lockfile doesn't say.

const fs = require('fs');
const path = require('path');

const MAX = 100; // rows printed per list; the total is always printed

class InputError extends Error {}

// Names come from files other people wrote: one line, no control or direction characters.
// eslint-disable-next-line no-control-regex
const plain = (v) => String(v ?? '').replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069]+/g, ' ').trim().slice(0, 200);

// The same package is spelled differently by different tools; this is the spelling used to compare.
function packageId(type, name, version) {
  let n = String(name), v = String(version ?? '');
  if (type === 'pypi') n = n.toLowerCase().replace(/[-_.]+/g, '-');
  if (type === 'golang') { n = n.toLowerCase(); v = v.replace(/^v/, ''); }
  return { name: `${type}/${n}`, version: v, key: `${type}/${n}@${v}` };
}

const pack = (type, name, version, hashes = [], urls = [], extra = {}) => ({ ...packageId(type, name, version), hashes, urls: urls.filter(Boolean), bare: !hashes.length, ...extra });
const integrity = (v) => String(v || '').split(/\s+/).map((h) => h.match(/^(sha\d+)-(.+)$/)).filter(Boolean).map((m) => `${m[1].toUpperCase()}:${m[2]}`);
const all = (text, re) => [...text.matchAll(re)].map((m) => m[1]);
const decode = (s) => { try { return decodeURIComponent(s); } catch { return s; } };

function readText(file) {
  try { return fs.readFileSync(file, 'utf8'); } catch (e) { throw new InputError(`cannot read ${file}: ${e.code || e.message}`); }
}

function npmLock(text, file) {
  let doc;
  try { doc = JSON.parse(text); } catch { throw new InputError(`${file} is not valid JSON.`); }
  if (!doc.packages) throw new InputError(`${file} is an old npm lockfile (version 1). Refresh it with: npm install --package-lock-only --ignore-scripts`);
  return Object.entries(doc.packages).filter(([p, e]) => p.includes('node_modules/') && !e.link).map(([p, e]) => pack('npm', e.name || p.slice(p.lastIndexOf('node_modules/') + 13), e.version, integrity(e.integrity), [e.resolved], { dev: Boolean(e.dev || e.devOptional), optional: Boolean(e.optional || e.devOptional), script: Boolean(e.hasInstallScript) }));
}

function pnpmLock(text) {
  const out = [];
  let inside = false;
  for (const l of text.split(/\r?\n/)) {
    if (/^\S/.test(l)) inside = l.startsWith('packages:');
    if (!inside) continue;
    const m = l.match(/^ {2}'?\/?(@?[^@'\s][^@']*)@([^'(]+)(?:\(.*)?'?:\s*$/);
    if (m) { out.push(pack('npm', m[1], m[2])); continue; }
    const last = out[out.length - 1];
    if (!last) continue;
    if (/^ {4}resolution:/.test(l)) {
      last.hashes = integrity((l.match(/integrity: '?([^,}'\s]+)/) || [])[1]);
      last.bare = !last.hashes.length;
      last.urls = all(l, /(?:tarball|repo): '?([^,}'\s]+)/g);
    }
    // A git or tarball package has its address in the key and its version on a line of its own.
    const v = l.match(/^ {4}version: '?([^'\s]+)/);
    if (v) Object.assign(last, packageId('npm', last.name.slice(4), v[1]));
  }
  return out;
}

function yarnLock(text) {
  return text.split(/\r?\n(?:\r?\n)+/).map((block) => {
    const head = (block.split(/\r?\n/).find((l) => l && !l.startsWith('#')) || '').replace(/"/g, '');
    const value = (k) => (block.match(new RegExp(`^ {2}${k}:? "?([^"\\r\\n]+)"?\\s*$`, 'm')) || [])[1];
    const version = value('version'), resolution = value('resolution') || '';
    if (!version || head.startsWith('__metadata') || /@(workspace|link|portal):/.test(head)) return null;
    const name = resolution.match(/^(@?[^@]+)@/) || head.match(/^@?[^@]+@npm:(@?[^@,]+)@/) || head.match(/^(@?[^@]+)@/);
    const checksum = value('checksum'), resolved = value('resolved');
    // Yarn 2+ hashes its own archive, so the value only compares with one made under the same cache version.
    const hashes = [...integrity(value('integrity')), ...(checksum ? [checksum.includes('/') ? checksum.replace('/', ':') : `YARN:${checksum}`] : []), ...all(resolved || '', /#([0-9a-f]{40})$/g).map((h) => `SHA1:${h}`)];
    const from = resolution.match(/^@?[^@]+@((?:https?|git|ssh)[:@+].*)$/), archive = resolution.match(/__archiveUrl=([^&]+)/);
    return name && pack('npm', name[1], version, hashes, [resolved, from && from[1], archive && decode(archive[1])]);
  }).filter(Boolean);
}

// uv, Poetry and Cargo write the same [[package]] tables.
function tomlLock(type, own) {
  return (text) => text.split(/^\[\[package\]\]\s*$/m).slice(1).filter((b) => !own(b)).map((b) => {
    const value = (k) => (b.match(new RegExp(`^${k} = "([^"]*)"`, 'm')) || [])[1];
    const hashes = [...all(b, /\bhash = "(sha\d+:[^"]+)"/g), ...all(b, /^checksum = "([^"]+)"/gm).map((h) => `sha256:${h}`)];
    return pack(type, value('name'), value('version'), hashes, [...all(b, /\b(?:url|registry|git) = "([^"]+)"/g), type === 'cargo' && value('source')]);
  });
}

function goMod(text) {
  const out = [];
  let inside = false;
  for (const l of text.split(/\r?\n/)) {
    if (/^require\s*\(/.test(l)) { inside = true; continue; }
    if (/^\)/.test(l)) inside = false;
    const m = l.match(inside ? /^\s+(\S+)\s+(v\S+)/ : /^require\s+(\S+)\s+(v\S+)/);
    if (m) out.push(pack('golang', m[1], m[2]));
  }
  return out;
}

const goSum = (text) => [...text.matchAll(/^(\S+) (v[^\s/]+) (h1:\S+)$/gm)].map((m) => pack('golang', m[1], m[2], [m[3]]));

function requirements(text, file, notes) {
  notes.push(`${path.basename(file)} holds only what was written in it; packages those bring in are checked only if they are listed too.`);
  const out = [];
  for (const raw of text.replace(/\\\r?\n/g, ' ').split(/\r?\n/)) {
    const l = raw.replace(/(^|\s)#.*$/, '').trim();
    if (!l) continue;
    if (l.startsWith('-')) { notes.push(`Not followed in ${path.basename(file)}: ${plain(l)}`); continue; }
    const m = l.match(/^([A-Za-z0-9][\w.-]*)\s*(?:\[[^\]]*\])?\s*(?:={2,3}\s*([^\s;,*]+)(?=\s|;|$))?/);
    if (!m) notes.push(`Not understood in ${path.basename(file)}: ${plain(l)}`);
    else out.push(pack('pypi', m[1], m[2], all(l, /--hash[= ](sha\d+:\S+)/g), all(l, /@\s*((?:https?|git\+)\S+)/g), { loose: !m[2] }));
  }
  return out;
}

const LOCKS = [
  [/^(package-lock|npm-shrinkwrap)\.json$/, npmLock],
  [/^pnpm-lock\.yaml$/, pnpmLock],
  [/^yarn\.lock$/, yarnLock],
  [/^uv\.lock$/, tomlLock('pypi', (b) => /^source = \{ (virtual|editable|directory) =/m.test(b))],
  [/^poetry\.lock$/, tomlLock('pypi', () => false)],
  [/^Cargo\.lock$/, tomlLock('cargo', (b) => !/^source = /m.test(b))],
  [/^go\.mod$/, goMod],
  [/^go\.sum$/, goSum],
  [/^requirements.*\.txt$/, requirements],
];

function readLock(file, notes, text = readText(file)) {
  const known = LOCKS.find(([name]) => name.test(path.basename(file)));
  if (!known) throw new InputError(`${file}: this script reads package-lock.json, npm-shrinkwrap.json, pnpm-lock.yaml, yarn.lock, uv.lock, poetry.lock, Cargo.lock, go.mod, go.sum and requirements*.txt. Compare other lockfiles by hand and say so in the report.`);
  const found = known[1](text, file, notes);
  if (!found.length) throw new InputError(`${file}: found no packages in it, so nothing can be compared.`);
  return merge(found);
}

// One row per name and version. Copies of a package can differ, so their hashes and addresses are all kept.
function merge(rows) {
  const out = new Map();
  for (const p of rows) {
    const o = out.get(p.key);
    if (!o) { out.set(p.key, { ...p }); continue; }
    o.hashes = [...new Set([...o.hashes, ...p.hashes])];
    o.urls = [...new Set([...(o.urls || []), ...(p.urls || [])])];
    for (const k of ['bare', 'script', 'loose']) o[k] = o[k] || p[k];
    for (const k of ['dev', 'optional']) o[k] = o[k] && p[k]; // needed in production if any copy is
  }
  return [...out.values()];
}

// true: contents changed. false: same. null: no hash both sides share.
function contentsChanged(before, after) {
  const alg = (h) => h.split(':')[0];
  const known = new Set(before.hashes.map(alg)), now = after.hashes.filter((h) => known.has(alg(h)));
  if (!now.length) return null;
  // One Python version is several files, and lists of them differ between tools; elsewhere it is one file.
  return after.name.startsWith('pypi/') ? !now.some((h) => before.hashes.includes(h)) : now.some((h) => !before.hashes.includes(h));
}

function show(title, rows, say) {
  if (!rows.length) return;
  say(`${title}: ${rows.length}`);
  for (const r of rows.slice(0, MAX)) say(`    ${plain(r)}`);
  if (rows.length > MAX) say(`    ... and ${rows.length - MAX} more`);
}

// Prints what is new, changed and gone between two merged lists, and returns the versions whose contents changed.
function compare(before, after, say) {
  const byName = (rows) => rows.reduce((m, p) => m.set(p.name, [...(m.get(p.name) || []), p]), new Map());
  const old = new Map(before.map((p) => [p.key, p])), now = new Map(after.map((p) => [p.key, p])), a = byName(before), b = byName(after);
  const versions = (rows, other) => rows.filter((p) => !other.has(p.key)).map((p) => p.version || 'no version').join(', ');
  const moved = [...b].filter(([n]) => a.has(n)).map(([n, rows]) => [n, versions(a.get(n), now), versions(rows, old)]).filter(([, x, y]) => x || y);
  const added = after.filter((p) => !a.has(p.name)), removed = before.filter((p) => !b.has(p.name));
  const same = after.filter((p) => old.has(p.key)).map((p) => [p, contentsChanged(old.get(p.key), p)]);
  const altered = same.filter(([, c]) => c).map(([p]) => p), blind = same.filter(([, c]) => c === null).length;
  show('  New packages', added.map((p) => p.key), say);
  show('  Changed versions', moved.map(([n, x, y]) => `${n} ${x || '(kept)'} -> ${y || '(one version dropped)'}`), say);
  show('  Removed packages', removed.map((p) => p.key), say);
  if (!added.length && !moved.length && !removed.length && !altered.length) say('  No packages added, removed or changed.');
  if (blind) say(`  Contents not compared for ${blind} package(s): one side has no hash to compare.`);
  return altered;
}

module.exports = { InputError, compare, decode, merge, packageId, plain, readLock, readText, show };
