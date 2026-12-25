#!/usr/bin/env node
'use strict';

// Compares a rebuilt command-line program with the original, case by case.
//   node parity.js record <cases.json> <golden.json> [--timeout <seconds>] -- <original> [args...]
//   node parity.js check  <golden.json>              [--timeout <seconds>] -- <rebuild>  [args...]
// cases.json: [{ "name": "...", "args": ["..."], "stdin": "..." }]
// It RUNS the program you name, with your permissions, without a shell. Compares stdout, exit code
// and whether anything went to stderr; stderr's text, files written, timing and network use are not compared.
// Exit codes: 0 recorded or all equal, 1 differences or unrepeatable cases, 2 bad usage.

const fs = require('fs');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');

function run(command, c, seconds) {
  const r = spawnSync(command[0], [...command.slice(1), ...(c.args || [])], { input: c.stdin || '', timeout: seconds * 1000, killSignal: 'SIGKILL', maxBuffer: 64 * 1024 * 1024 });
  if (r.error && r.error.code === 'ETIMEDOUT') return { failed: `timed out after ${seconds} s` };
  if (r.error && r.error.code === 'ENOBUFS') return { failed: 'printed more than 64 MB' };
  // EPIPE, or EOF on Windows: the program ended without reading all its input, which is a normal result.
  if (r.error && !(['EPIPE', 'EOF'].includes(r.error.code) && (r.status !== null || r.signal))) throw new Error(`cannot run ${command[0]}: ${r.error.code || r.error.message}`);
  return { exit: r.status === null ? r.signal : r.status, sha256: sha(r.stdout), stdout: r.stdout.toString('utf8'), stderr: r.stderr.length > 0 };
}

function validCases(cases) {
  if (!Array.isArray(cases) || !cases.length) throw new Error('needs a list with at least one case');
  const names = new Set();
  for (const c of cases) {
    if (!c || typeof c.name !== 'string' || !c.name || names.has(c.name)) throw new Error('every case needs its own name');
    if (c.args !== undefined && !(Array.isArray(c.args) && c.args.every((a) => typeof a === 'string'))) throw new Error(`case ${c.name}: args must be a list of strings`);
    if (c.stdin !== undefined && typeof c.stdin !== 'string') throw new Error(`case ${c.name}: stdin must be a string`);
    names.add(c.name);
  }
  return cases;
}

function difference(want, got) {
  if (got.failed) return got.failed;
  const out = [];
  if (want.exit !== got.exit) out.push(`exit ${want.exit} became ${got.exit}`);
  if (want.stderr !== got.stderr) out.push(got.stderr ? 'stderr was empty and now has text' : 'stderr had text and is now empty');
  if (want.sha256 !== got.sha256) {
    const a = want.stdout.split('\n'), b = got.stdout.split('\n'), i = a.findIndex((l, n) => l !== b[n]), at = i < 0 ? a.length : i;
    const show = (l) => (l === undefined ? 'nothing' : JSON.stringify(l.slice(0, 80)));
    out.push(`stdout line ${at + 1}: ${show(a[at])} became ${show(b[at])}`);
  }
  return out.join('; ');
}

function main(argv) {
  const split = argv.indexOf('--'), head = split < 0 ? argv : argv.slice(0, split), command = split < 0 ? [] : argv.slice(split + 1);
  const t = head.indexOf('--timeout'), seconds = t < 0 ? 30 : Number(head[t + 1]);
  if (t >= 0) head.splice(t, 2);
  const [verb, ...files] = head;
  if (!command.length || !(seconds > 0) || !((verb === 'record' && files.length === 2) || (verb === 'check' && files.length === 1))) {
    console.error('Usage: node parity.js record <cases.json> <golden.json> [--timeout <seconds>] -- <original> [args...]\n       node parity.js check <golden.json> [--timeout <seconds>] -- <rebuild> [args...]');
    return 2;
  }
  try {
    const input = JSON.parse(fs.readFileSync(files[0], 'utf8'));
    const cases = validCases(verb === 'record' ? input : input && input.cases);
    let bad = 0;
    const recorded = [];
    for (const c of cases) {
      const got = run(command, c, seconds);
      let why;
      if (verb === 'record') {
        why = got.failed || (difference(got, run(command, c, seconds)) && 'not repeatable: two runs of the original differ, so fix its clock, seed or input first');
        recorded.push({ ...c, expect: got });
      } else why = difference(c.expect || {}, got);
      if (why) { bad++; console.log(`DIFF ${c.name}: ${why}`); }
    }
    console.log(`${cases.length - bad}/${cases.length} cases ${verb === 'record' ? 'recorded' : 'match the original'}`);
    if (bad) return 1;
    if (verb === 'record' && recorded.every((c) => c.expect.exit !== 0 && !c.expect.stdout)) {
      console.log('Not saved: every case failed without output, so the original probably never ran. Check the command, or add a case that succeeds.');
      return 1;
    }
    if (verb === 'record') fs.writeFileSync(files[1], `${JSON.stringify({ cases: recorded }, null, 2)}\n`);
    return 0;
  } catch (e) { console.error(`parity: ${e.message}`); return 2; }
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));
