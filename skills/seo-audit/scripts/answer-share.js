#!/usr/bin/env node
'use strict';

// Counts how often AI answers mention or cite a site, from answers somebody really collected, and says how sure
// that number is. Input: one JSON object per line, {"engine":"chatgpt","question":"...","mentioned":true,"cited":false}.
// Usage: node answer-share.js <answers.jsonl> [--previous <older.jsonl>] [--json]
// Exit: 0 report written, 2 bad arguments or a line it cannot use. Read-only.

const fs = require('fs');

const SMALL = 30;

function load(file) {
  const rows = fs.readFileSync(file, 'utf8').replace(/^\ufeff/, '').split(/\r?\n/).map((line, i) => ({ line, n: i + 1 })).filter((l) => l.line.trim()).map(({ line, n }) => {
    let r = null;
    try {
      r = JSON.parse(line);
    } catch {
      // Reported below with the other unusable lines.
    }
    if (!r || typeof r.engine !== 'string' || !r.engine || typeof r.question !== 'string' || !r.question || typeof r.mentioned !== 'boolean' || typeof r.cited !== 'boolean') throw new Error(`${file} line ${n}: needs engine, question, and true or false for mentioned and cited`);
    return r;
  });
  if (!rows.length) throw new Error(`${file} has no answers`);
  return rows;
}

// Wilson 95% range: stays sensible for small samples and rates near 0 or 1.
function share(rows, field) {
  const n = rows.length;
  const count = rows.filter((r) => r[field]).length;
  const z = 1.96;
  const p = count / n;
  const mid = (p + (z * z) / (2 * n)) / (1 + (z * z) / n);
  const half = (z / (1 + (z * z) / n)) * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
  return { count, rate: p, low: Math.max(0, mid - half), high: Math.min(1, mid + half) };
}

// Compares each question with itself and gives every question equal weight, so asking one of them more often
// this time doesn't look like a change. The spread uses (x+1)/(n+2), which stays above zero for 0% and 100%.
function change(now, before) {
  if (!before.length) return { verdict: 'no earlier answers' };
  const shared = [...new Set(now.map((r) => r.question))].filter((q) => before.some((r) => r.question === q));
  if (!shared.length) return { verdict: 'no shared questions' };
  const sum = { now: 0, before: 0, spread: 0 };
  const enough = [now, before].every((rows) => rows.filter((r) => shared.includes(r.question)).length >= SMALL);
  for (const q of shared) {
    for (const [k, rows] of [['now', now], ['before', before]]) {
      const mine = rows.filter((r) => r.question === q);
      const cited = mine.filter((r) => r.cited).length;
      const p = (cited + 1) / (mine.length + 2);
      sum[k] += cited / mine.length / shared.length;
      sum.spread += (p * (1 - p)) / mine.length / shared.length ** 2;
    }
  }
  const d = sum.now - sum.before;
  const noise = 1.96 * Math.sqrt(sum.spread);
  return { sharedQuestions: shared.length, before: sum.before, now: sum.now, verdict: Math.abs(d) <= noise ? 'within noise' : !enough ? 'too few answers to tell' : d > 0 ? 'up' : 'down' };
}

const pct = (x) => `${Math.round(x * 100)}%`;
const show = (s, n) => `${s.count}/${n} = ${pct(s.rate)} (likely ${pct(s.low)} to ${pct(s.high)})`;

function main(argv) {
  let file = null;
  let previous = null;
  let json = false;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--json') json = true;
    else if (argv[i] === '--previous' && argv[i + 1]) previous = argv[++i];
    else if (file === null && !argv[i].startsWith('-')) file = argv[i];
    else return fail(`unexpected argument: ${argv[i]}`);
  }
  if (file === null) return fail('usage: node answer-share.js <answers.jsonl> [--previous <older.jsonl>] [--json]');
  let rows;
  let old;
  try {
    rows = load(file);
    old = previous ? load(previous) : null;
  } catch (err) {
    return fail(err.message);
  }
  const engines = [...new Set(rows.map((r) => r.engine))].map((engine) => {
    const mine = rows.filter((r) => r.engine === engine);
    return { engine, answers: mine.length, questions: new Set(mine.map((r) => r.question)).size, small: mine.length < SMALL, mentioned: share(mine, 'mentioned'), cited: share(mine, 'cited'), ...(old && { change: change(mine, old.filter((r) => r.engine === engine)) }) };
  });
  if (json) console.log(JSON.stringify({ engines }, null, 2));
  else {
    for (const e of engines) {
      console.log(`${e.engine}: ${e.answers} answers to ${e.questions} question(s)${e.small ? `, too few to rely on (under ${SMALL})` : ''}\n  mentioned ${show(e.mentioned, e.answers)}\n  cited     ${show(e.cited, e.answers)}`);
      if (e.change) console.log(`  change in cited: ${e.change.verdict}${e.change.sharedQuestions ? `, ${pct(e.change.before)} to ${pct(e.change.now)} on ${e.change.sharedQuestions} shared question(s)` : ''}`);
    }
    console.log('Holds for these questions, asked this way, at that time. Repeats of one question are not independent, so the real range is wider.');
  }
  return 0;
}

function fail(message) {
  console.error(`answer-share: ${message}`);
  return 2;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));
