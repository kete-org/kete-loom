#!/usr/bin/env node
'use strict';

// Checks that an investigation's findings go no further than its recorded evidence. Read-only.
//   node casebook.js check <casebook.json> [--target <file>]
// Exit codes: 0 sound, 1 problems found, 2 bad usage or unreadable casebook. Format: references/casebook.md

const fs = require('fs');
const crypto = require('crypto');

const CONFIDENCE = ['observed', 'derived', 'inferred'];
const SOURCES = ['static', 'runtime', 'capture', 'document'];
const NEGATIVE = /\b(never|no|not|none|nothing|without|cannot)\b|n't\b/i;
const text = (v) => typeof v === 'string' && v.trim() !== '';
const list = (v) => (Array.isArray(v) ? v : []);

function problems(book) {
  const out = [], target = (book && book.target) || {};
  for (const k of ['name', 'authority', 'purpose']) if (!text(target[k])) out.push(`target: ${k} is missing`);
  if (!/^[0-9a-f]{64}$/.test(target.sha256 || '') && !text(target.version)) out.push('target: give its sha256, or a version when it is not one file');

  for (const k of ['evidence', 'findings', 'unknowns']) if (book[k] !== undefined && !Array.isArray(book[k])) out.push(`${k} must be a list`);

  const evidence = new Map();
  for (const e of list(book.evidence)) {
    const id = e && e.id;
    if (!text(id)) { out.push('evidence: an entry has no id'); continue; }
    if (evidence.has(id)) out.push(`evidence ${id}: recorded twice`);
    evidence.set(id, e);
    for (const k of ['where', 'what', 'how']) if (!text(e[k])) out.push(`evidence ${id}: ${k} is missing`);
    if (!SOURCES.includes(e.source)) out.push(`evidence ${id}: source must be ${SOURCES.join(', ')}`);
    if (!['complete', 'partial'].includes(e.coverage)) out.push(`evidence ${id}: coverage must be complete or partial`);
    if (e.source === 'runtime' && target.may_run !== true) out.push(`evidence ${id}: came from running the target, but target.may_run is not true`);
  }

  list(book.findings).forEach((f, i) => {
    const name = `finding ${i + 1}${text(f && f.claim) ? ` ("${f.claim.slice(0, 60)}")` : ''}`;
    if (!text(f && f.claim)) { out.push(`${name}: claim is missing`); return; }
    if (!CONFIDENCE.includes(f.confidence)) out.push(`${name}: confidence must be ${CONFIDENCE.join(', ')}`);
    for (const k of ['evidence', 'against']) if (f[k] !== undefined && !Array.isArray(f[k])) out.push(`${name}: ${k} must be a list`);
    if (NEGATIVE.test(f.claim) && typeof f.absence !== 'boolean') out.push(`${name}: reads like a claim that something does not happen; set absence to true, or to false if it is not`);
    const cited = list(f.evidence);
    if (!cited.length) out.push(`${name}: cites no evidence; record it as an unknown instead`);
    for (const id of [...cited, ...list(f.against)]) if (!evidence.has(id)) out.push(`${name}: ${id} is not recorded`);
    const known = cited.map((id) => evidence.get(id)).filter(Boolean);
    if (f.absence && !known.some((e) => e.coverage === 'complete')) out.push(`${name}: claims an absence, which needs evidence with complete coverage`);
    if (f.runtime && f.confidence !== 'inferred' && !known.some((e) => e.source === 'runtime' || e.source === 'capture')) out.push(`${name}: claims runtime behaviour without a run or a capture; mark it inferred`);
    if (list(f.against).length && !text(f.resolution)) out.push(`${name}: ${f.against.join(', ')} contradicts it and no resolution is given`);
  });

  for (const u of list(book.unknowns)) {
    if (!text(u && u.question)) out.push('unknown: question is missing');
    else if (!text(u.settle)) out.push(`unknown "${u.question.slice(0, 60)}": settle (what would answer it) is missing`);
  }
  return out;
}

function main(argv) {
  const [verb, file, flag, target, ...extra] = argv;
  if (verb !== 'check' || !file || (flag && (flag !== '--target' || !target)) || extra.length) { console.error('Usage: node casebook.js check <casebook.json> [--target <file>]'); return 2; }
  let book, found;
  try {
    book = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!book || typeof book !== 'object' || Array.isArray(book)) throw new Error('the casebook must be a JSON object');
    found = problems(book);
    if (target) {
      const sha = crypto.createHash('sha256').update(fs.readFileSync(target)).digest('hex');
      if (sha !== (book.target || {}).sha256) found.push(`target: ${target} has sha256 ${sha}, not the one that was studied`);
    }
  } catch (e) { console.error(`casebook: ${e.message}`); return 2; }
  for (const p of found) console.log(`✗ ${p}`);
  const n = list(book.findings).length;
  console.log(`${found.length ? `${found.length} problem(s); ` : ''}${n} finding${n === 1 ? '' : 's'}, ${list(book.evidence).length} evidence records, ${list(book.unknowns).length} open questions`);
  return found.length ? 1 : 0;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));
module.exports = { problems };
