#!/usr/bin/env node
'use strict';

// Checks that an SBOM is worth trusting before it is signed, scanned or accepted from a supplier.
//   node sbom-check.js <sbom.json> [--lock <lockfile>]... [--previous <older-sbom.json>] [--omit-dev]
//                      [--lookup [--private <name prefix>]...]
// Reads CycloneDX JSON and SPDX 2.x JSON. Generators can write a valid, empty SBOM and exit 0, so:
//   --lock      every package in the lockfile must be in the SBOM. --omit-dev accepts missing npm development packages.
//   --previous  what is new, gone or changed since the last release, and versions whose contents changed.
//   --lookup    has any package been reported as malicious since? Sends package names to osv.dev, except those
//               starting with a --private prefix or downloaded from a private registry.
// Read-only, and offline without --lookup. An SBOM is untrusted text: names are printed on one line without control characters.
// Exit codes: 0 done, 1 empty, incomplete or changed contents, or malware, 2 bad input.

const path = require('path');
const { InputError, compare, decode, merge, packageId, plain, readText, show } = require('./packages.js');
const { readLock } = require('./lockfiles.js');
const { askable, reported } = require('./registry.js');

const USAGE = 'usage: sbom-check.js <sbom.json> [--lock <lockfile>]... [--previous <older-sbom.json>] [--omit-dev] [--lookup [--private <prefix>]...]';

const list = (v) => (Array.isArray(v) ? v : []);
const given = (v) => (typeof v === 'string' ? Boolean(v.trim()) && !/^(NOASSERTION|NONE|unknown)$/i.test(v.trim()) : Boolean(v && typeof v === 'object'));

function fromPurl(purl) {
  const m = typeof purl === 'string' && purl.match(/^pkg:([^/]+)\/([^?#]+)/);
  if (!m) return null;
  const at = m[2].lastIndexOf('@');
  return packageId(m[1].toLowerCase(), decode(at > 0 ? m[2].slice(0, at) : m[2]), at > 0 ? decode(m[2].slice(at + 1)) : '');
}

function readJson(file) {
  try { return JSON.parse(readText(file)); } catch (e) {
    if (e instanceof InputError) throw e;
    throw new InputError(`${file} is not JSON. Export the SBOM as CycloneDX JSON or SPDX 2.x JSON.`);
  }
}

function row(purl, name, version, hashes, fields, urls) {
  const id = fromPurl(purl) || packageId('?', name, version);
  return { ...id, urls, hashes: hashes.map(([alg, value]) => `${String(alg).toUpperCase().replace(/[^A-Z0-9]/g, '')}:${String(value).toLowerCase()}`), fields: { version: given(id.version), identifier: given(purl) || fields.cpe, hash: hashes.length > 0, licence: fields.licence, producer: fields.producer } };
}

function readCycloneDx(doc) {
  const all = [];
  const walk = (components) => { for (const c of list(components)) if (c && typeof c === 'object') { all.push(c); walk(c.components); } };
  walk(doc.components);
  // Trivy and Syft also list the lockfile or operating system itself; those are not packages.
  const packages = all.filter((c) => c.purl || !['file', 'application', 'operating-system'].includes(c.type)).map((c) => row(c.purl, c.group ? `${c.group}/${c.name}` : c.name, c.version, list(c.hashes).filter((h) => h && h.content).map((h) => [h.alg, h.content]), {
    cpe: given(c.cpe),
    licence: list(c.licenses).some((l) => l && (given(l.expression) || (l.license && (given(l.license.id) || given(l.license.name))))),
    producer: [c.supplier, c.manufacturer].some((p) => p && given(p.name)) || given(c.publisher) || given(c.author) || list(c.authors).length > 0,
  }, list(c.externalReferences).filter((e) => e && e.type === 'distribution' && given(e.url)).map((e) => e.url)));
  const m = doc.metadata || {};
  const tools = Array.isArray(m.tools) ? m.tools : [...list(m.tools && m.tools.components), ...list(m.tools && m.tools.services)];
  return {
    format: `CycloneDX ${plain(doc.specVersion)}`, packages,
    document: { author: list(m.authors).length > 0 || given(m.manufacturer) || given(m.supplier), timestamp: given(m.timestamp), tool: tools.some((t) => t && t.name), 'tool version': tools.some((t) => t && t.version), 'generation context': list(m.lifecycles).length > 0, 'SBOM version': Boolean(doc.version || doc.serialNumber), 'dependency relationships': list(doc.dependencies).some((d) => d && list(d.dependsOn).length) },
  };
}

function readSpdx(doc) {
  const rel = list(doc.relationships).filter(Boolean);
  const product = new Set([...list(doc.documentDescribes), ...rel.filter((r) => r.spdxElementId === 'SPDXRef-DOCUMENT' && r.relationshipType === 'DESCRIBES').map((r) => r.relatedSpdxElement)]);
  const packages = list(doc.packages).filter((p) => p && !product.has(p.SPDXID)).map((p) => {
    const ref = (type) => (list(p.externalRefs).find((r) => r && type.test(r.referenceType)) || {}).referenceLocator;
    return row(ref(/^purl$/), p.name, p.versionInfo, list(p.checksums).filter((h) => h && h.checksumValue).map((h) => [h.algorithm, h.checksumValue]), {
      cpe: given(ref(/^cpe/)), licence: given(p.licenseDeclared) || given(p.licenseConcluded), producer: given(p.supplier) || given(p.originator),
    }, given(p.downloadLocation) ? [p.downloadLocation] : []);
  });
  const info = doc.creationInfo || {}, creators = list(info.creators).map(String), tool = creators.find((c) => /^Tool:/.test(c));
  return {
    format: plain(doc.spdxVersion), packages,
    document: { author: creators.some((c) => /^(Person|Organization):/.test(c)), timestamp: given(info.created), tool: Boolean(tool), 'tool version': /-v?\d/.test(tool || ''), 'generation context': given(info.comment), 'SBOM version': given(doc.documentNamespace), 'dependency relationships': rel.some((r) => /DEPEND|CONTAIN/.test(r.relationshipType)) },
  };
}

function readSbom(file) {
  const doc = readJson(file);
  if (doc && doc.bomFormat === 'CycloneDX') return readCycloneDx(doc);
  if (doc && /^SPDX-2\./.test(doc.spdxVersion)) return readSpdx(doc);
  throw new InputError(`${file} is not CycloneDX JSON or SPDX 2.x JSON${doc && doc['@graph'] ? ' (SPDX 3 is not supported yet)' : ''}.`);
}

function compareLock(file, sbom, omitDev, say) {
  if (path.basename(file) === 'go.sum') throw new InputError(`${file} also lists modules the build does not use. Pass go.mod.`);
  const notes = [], odd = [], locked = readLock(file, notes, odd), have = new Set(sbom.packages.map((p) => p.key));
  if (!locked.length) throw new InputError(`${file}: found no packages in it, so nothing can be compared.`);
  const missing = locked.filter((p) => !have.has(p.key));
  const skipped = missing.filter((p) => p.dev && omitDev);
  const optional = missing.filter((p) => p.optional && !skipped.includes(p));
  const gaps = missing.filter((p) => !skipped.includes(p) && !optional.includes(p));
  say(`Completeness against ${plain(file)}: ${locked.length - missing.length} of ${locked.length} packages are in the SBOM`);
  show('  MISSING', gaps.map((p) => `${p.loose ? `${p.name} (no exact version in the lockfile)` : p.key}${p.dev ? ' (dev)' : ''}`), say);
  show('  Optional packages not listed (normal if they are for another platform)', optional.map((p) => p.key), say);
  if (skipped.length) say(`  ${skipped.length} development package(s) left out, as asked. They still run on developer and build machines.`);
  for (const n of notes) say(`  Note: ${n}`);
  for (const o of odd) say(`  Note: not followed in ${plain(path.basename(file))}: ${plain(o)}`);
  return gaps.length > 0;
}

function comparePrevious(file, sbom, say) {
  const old = readSbom(file);
  say(`Changes since ${plain(file)} (${old.format})`);
  if (!old.packages.length) { say('  The previous SBOM lists no packages, so there is nothing to compare with.'); return true; }
  const altered = compare(merge(old.packages), merge(sbom.packages), say);
  show('  SAME VERSION, DIFFERENT CONTENTS (published versions should never change; stop and find out why)', altered.map((p) => p.key), say);
  return altered.length > 0;
}

async function lookUp(sbom, hidden, fetch, say) {
  const rows = merge(sbom.packages), asked = rows.filter((p) => askable(p, hidden));
  let found;
  try { found = [...await reported(asked, fetch)]; } catch (e) { say(`Malware list (OSV): COULD NOT BE READ: ${plain(e.message)}`); return true; }
  const bad = found.filter(([, r]) => r.malicious.length);
  say(`Malware list (OSV): asked about ${asked.length} of ${rows.length} packages`);
  show('  REPORTED AS MALICIOUS', bad.map(([key, r]) => `${key}: ${r.malicious.join(', ')}`), say);
  const other = found.filter(([, r]) => r.other).length;
  if (other) say(`  Packages with other known problems: ${other}. Rank them with osv-scanner or trivy.`);
  show('  Not looked up (private, no version, or an ecosystem this script does not know)', rows.filter((p) => !asked.includes(p)).map((p) => p.key), say);
  return bad.length > 0;
}

async function main(argv, { say, fetch }) {
  const opt = { locks: [], private: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--omit-dev') opt.omitDev = true;
    else if (a === '--lookup') opt.lookup = true;
    else if (['--lock', '--previous', '--private'].includes(a)) {
      const v = argv[++i];
      if (!v || v.startsWith('--')) throw new InputError(`${a} needs a file\n${USAGE}`);
      if (a === '--lock') opt.locks.push(v); else if (a === '--private') opt.private.push(v); else opt.previous = v;
    } else if (a.startsWith('--') || opt.file) throw new InputError(`unexpected argument: ${a}\n${USAGE}`);
    else opt.file = a;
  }
  if (!opt.file) throw new InputError(USAGE);

  const sbom = readSbom(opt.file), total = sbom.packages.length;
  say(`${plain(opt.file)}: ${sbom.format}, ${total} package${total === 1 ? '' : 's'}`);
  if (!total) {
    say('FAILED: this SBOM lists no packages. The tool probably found no lockfile it understands. A vulnerability scan of this file would find nothing and look clean.');
    return 1;
  }
  let bad = false;
  if (!opt.locks.length) say('Completeness: NOT CHECKED. Pass --lock <lockfile> to prove nothing is missing.');
  for (const f of opt.locks) bad = compareLock(f, sbom, opt.omitDev, say) || bad;
  if (opt.previous) bad = comparePrevious(opt.previous, sbom, say) || bad;

  if (opt.lookup) bad = await lookUp(sbom, opt.private, fetch, say) || bad;

  const empty = Object.keys(sbom.packages[0].fields).map((f) => [f, sbom.packages.filter((p) => !p.fields[f]).length]).filter(([, n]) => n);
  const docs = Object.entries(sbom.document).filter(([, ok]) => !ok).map(([f]) => f);
  if (empty.length || docs.length) say('Fields not filled in (2026 minimum elements)');
  for (const [f, n] of empty) say(`  ${f}: ${n} of ${total} packages`);
  if (docs.length) say(`  document: ${docs.join(', ')}`);
  say(bad ? 'RESULT: problems found' : 'RESULT: no problems in what was checked');
  return bad ? 1 : 0;
}

module.exports = { main };

if (require.main === module) {
  main(process.argv.slice(2), { say: (l) => console.log(l), fetch: globalThis.fetch }).then((code) => { process.exitCode = code; }, (e) => {
    if (!(e instanceof InputError)) throw e;
    console.error(plain(e.message.split('\n')[0]) + (e.message.includes('\n') ? `\n${USAGE}` : ''));
    process.exitCode = 2;
  });
}
