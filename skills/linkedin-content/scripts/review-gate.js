#!/usr/bin/env node
'use strict';

// Decides what happens after an independent review of a draft, so neither the writer nor the critic does.
// The critic's answer is JSON: {"issues":[{"rule":"R-001 | truth | off-limits | general","quote":"exact words","problem":"..."}]}.
// Severity comes from the user's own rules file, a finding must quote the draft, and there are at most three rounds.
// Anything it can't read (a rule line, a rule id, a severe finding with the wrong words) is an error, never a pass.
// Rules look like: - R-001 | severe | Never open with a question | from: edit 2026-12-01   (P- lines are only proposals)
// Usage: node review-gate.js <draft> <verdict.json> --state <file> [--rules rules.md] [--json]
// Use a new state file for each post. Exit: 0 pass, 1 revise, 3 stop and give it to the user, 2 bad input (no round used).

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { norm } = require('./draft-evidence.js');

const MAX_ROUNDS = 3;
const MAX_MILD = 3;
const ALWAYS_SEVERE = new Set(['truth', 'off-limits']);

function parseRules(text) {
  const rules = new Map();
  for (const line of text.split(/\r?\n/)) {
    if (!/\bR-\d+/i.test(line) || !/^\s*[-*]\s|\|/.test(line) || /^\s*(?:[-*]\s+)?\**P-\d+/i.test(line)) continue;
    const m = line.match(/^\s*(?:[-*]\s+)?\**(R-\d+)\**\s*\|\s*(severe|mild)\s*\|\s*(\S.*)/i);
    if (!m) throw new Error(`cannot read this rule: "${line.trim()}"; write it as "- R-001 | severe | the rule | from: ..."`);
    if (!/^retired:/i.test(m[3])) rules.set(m[1].toUpperCase(), m[2].toLowerCase());
  }
  return rules;
}

function parseVerdict(text) {
  // An example of the format next to the answer could be read as the answer.
  if ((text.match(/"issues"\s*:/g) || []).length > 1) throw new Error('the critic gave more than one "issues" list; ask for one JSON object and nothing else');
  const fenced = [...text.matchAll(/```(?:json)?\s*([\s\S]*?)```/g)].pop();
  let v = null;
  try {
    v = JSON.parse(fenced ? fenced[1] : text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
  } catch {
    // Reported below with the other unusable answers.
  }
  if (v && Array.isArray(v.issues) && v.issues.every((i) => i && typeof i.rule === 'string' && typeof i.quote === 'string')) return v.issues;
  throw new Error('the critic\'s answer has no usable "issues" list; ask it again');
}

// For finding a quote again: list bullets, quote marks around it and end punctuation don't matter.
const plain = (s) => norm(s.replace(/^\s*(?:[-*•→]|\d+[.)])\s+/gm, '')).replace(/^["'\s]+|["'\s.,;:!?]+$/g, '');

function judge(draft, issues, rules) {
  const text = plain(draft);
  const counted = [];
  const unproven = [];
  for (const { rule, quote, problem } of issues) {
    const id = rule.trim();
    const severity = ALWAYS_SEVERE.has(id.toLowerCase()) ? 'severe' : id.toLowerCase() === 'general' ? 'mild' : rules.get(id.toUpperCase());
    if (!severity) throw new Error(`"${id}" is not truth, off-limits, general or a rule in force; ask the critic to use one of those`);
    const found = plain(quote) ? text.includes(plain(quote)) : norm(quote) !== '' && norm(draft).includes(norm(quote));
    if (!found && severity === 'severe') throw new Error(`a severe finding (${id}) quotes words that are not in the draft: "${quote}"; ask the critic for the exact words`);
    (found ? counted : unproven).push({ rule: id, severity, quote, problem: String(problem || '') });
  }
  const severe = counted.filter((i) => i.severity === 'severe').length;
  const mild = counted.length - severe;
  return { pass: severe === 0 && mild <= MAX_MILD, severe, mild, issues: counted.sort((a, b) => (b.severity === 'severe') - (a.severity === 'severe')), unproven };
}

function loadState(file) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (e) {
    if (e.code === 'ENOENT') return { rounds: [] };
    throw e;
  }
  let state;
  try {
    state = JSON.parse(text);
  } catch {
    state = null;
  }
  if (!state || !Array.isArray(state.rounds)) throw new Error(`${file} is damaged; it holds the round count, so look at it before starting a new one`);
  return state;
}

function main(argv) {
  const opts = {};
  const files = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') opts.json = true;
    else if (a === '--rules' || a === '--state') {
      if (argv[i + 1] === undefined) return fail(`${a} needs a value`);
      opts[a.slice(2)] = argv[++i];
    } else if (a.startsWith('--')) return fail(`unknown option ${a}`);
    else files.push(a);
  }
  if (files.length !== 2 || !opts.state) return fail('give the draft, the verdict and --state <file>');

  let r;
  try {
    const draft = fs.readFileSync(files[0], 'utf8');
    const state = loadState(opts.state);
    const last = state.rounds[state.rounds.length - 1];
    if (last && last.action === 'stop') return fail(`already stopped after ${state.rounds.length} rounds; the user decides now`, 3);
    if (last && last.action === 'pass') return fail('this post already passed; use a new state file for a new check');
    const hash = crypto.createHash('sha256').update(norm(draft)).digest('hex');
    if (last && last.draft === hash) return fail('the draft is unchanged since the last round; fix the open issues before asking again');
    const rules = opts.rules ? parseRules(fs.readFileSync(opts.rules, 'utf8')) : new Map();
    const issues = parseVerdict(fs.readFileSync(files[1], 'utf8'));
    const answer = crypto.createHash('sha256').update(JSON.stringify(issues)).digest('hex');
    const { pass, ...result } = judge(draft, issues, rules);
    // The same findings may honestly come back, but only if every one still applies.
    if (result.unproven.length && state.rounds.some((x) => x.answer === answer)) return fail('this answer was already counted; the new draft needs a new review');
    const round = state.rounds.length + 1;
    r = { action: pass ? 'pass' : round >= MAX_ROUNDS ? 'stop' : 'revise', round, maxRounds: MAX_ROUNDS, ...result };
    state.rounds.push({ draft: hash, answer, action: r.action, severe: r.severe, mild: r.mild });
    fs.mkdirSync(path.dirname(path.resolve(opts.state)), { recursive: true });
    fs.writeFileSync(`${opts.state}.tmp`, `${JSON.stringify(state, null, 2)}\n`);
    fs.renameSync(`${opts.state}.tmp`, opts.state);
  } catch (e) {
    return fail(e.code ? `cannot use ${e.path || 'a file'}: ${e.code}` : e.message);
  }

  if (opts.json) process.stdout.write(`${JSON.stringify(r, null, 2)}\n`);
  else {
    const next = { pass: 'show it to the user', revise: 'fix only these issues, then review again', stop: 'give the draft and these issues to the user; no further rounds' }[r.action];
    process.stdout.write(`Round ${r.round} of ${MAX_ROUNDS}: ${r.action.toUpperCase()} (${r.severe} severe, ${r.mild} mild): ${next}\n`);
    for (const i of r.issues) process.stdout.write(`  ${i.severity.padEnd(6)} ${i.rule}: "${i.quote}" ${i.problem}\n`);
    if (r.unproven.length) process.stdout.write(`  Not counted, quote not in the draft: ${r.unproven.map((i) => i.rule).join(', ')}\n`);
  }
  return { pass: 0, revise: 1, stop: 3 }[r.action];
}

function fail(msg, code = 2) {
  process.stderr.write(`review-gate: ${msg}\n`);
  return code;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));

module.exports = { parseRules, parseVerdict, judge };
