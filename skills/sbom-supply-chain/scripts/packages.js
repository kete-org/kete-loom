'use strict';

// Shared by the other scripts here: package names, printing, and the comparison of two lists.
// A package is { name, version, key, hashes: ['ALG:value'], urls: [], bare, dev, optional, script, loose }.
// `bare`: at least one copy has no hash. `unhashed`: at least one of its files has none. `script` is undefined when
// the lockfile doesn't say. `raw` is a Go module's real spelling.

const fs = require('fs');

const MAX = 100; // rows printed per list; the total is always printed

class InputError extends Error {}

// Names come from files other people wrote: one line, no control or direction characters, no GitHub log commands.
// eslint-disable-next-line no-control-regex
const plain = (v) => String(v ?? '').replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069]+/g, ' ').replace(/:(?=:)/g, ': ').replace(/##(?=\[)/g, '# #').trim().slice(0, 200);

// The same package is spelled differently by different tools; this is the spelling used to compare.
function packageId(type, name, version) {
  let n = String(name), v = String(version ?? '');
  if (type === 'pypi') n = n.toLowerCase().replace(/[-_.]+/g, '-');
  if (type === 'golang') { n = n.toLowerCase(); v = v.replace(/^v/, ''); }
  return { ...(type === 'golang' ? { raw: String(name) } : {}), name: `${type}/${n}`, version: v, key: `${type}/${n}@${v}` };
}

const decode = (s) => { try { return decodeURIComponent(s); } catch { return s; } };

function readText(file) {
  try { return fs.readFileSync(file, 'utf8'); } catch (e) { throw new InputError(`cannot read ${file}: ${e.code || e.message}`); }
}

// One row per name and version. Copies of a package can differ, so their hashes and addresses are all kept.
function merge(rows) {
  const out = new Map();
  for (const p of rows) {
    const o = out.get(p.key);
    if (!o) { out.set(p.key, { ...p }); continue; }
    o.hashes = [...new Set([...o.hashes, ...p.hashes])];
    o.urls = [...new Set([...(o.urls || []), ...(p.urls || [])])];
    for (const k of ['bare', 'script', 'loose', 'unhashed']) o[k] = o[k] || p[k];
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

module.exports = { InputError, compare, decode, merge, packageId, plain, readText, show };
