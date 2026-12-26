#!/usr/bin/env node
'use strict';

// Checks that every GitHub Action a repository uses is pinned to a commit that really is the version it claims.
//   node action-check.js [<repository folder>] [--allow <owner/repo@commit>]...
// Reads .github/workflows/ and every action.yml. Asks github.com for each action's tags with `git ls-remote`,
// so it needs git and network access, but no token. Runs none of the actions.
// Reads workflows without a YAML parser: it knows the ordinary ways to write a line and reports every other one.
// Not covered: actions that a used action uses itself, `container:` and `services:` images, Dockerfiles, and
// whether the pinned code is any good.
// Exit codes: 0 nothing to stop for, 1 needs a person, 2 bad input.

const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { InputError, plain, readText, show } = require('./packages.js');

const USAGE = 'usage: action-check.js [<repository folder>] [--allow <owner/repo@commit>]...';
// Every `uses:` on a line, with whatever follows it.
const USES = /(?:^|[\s,[{"'-])uses["']?\s*:\s*(["']?)([^\s"',}]*)\1/g;

function files(root) {
  const out = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name), workflow = /\.ya?ml$/.test(e.name) && path.relative(root, dir) === path.join('.github', 'workflows');
      if (e.isDirectory() && !['node_modules', '.git'].includes(e.name)) walk(p);
      else if (workflow || (e.isFile() && /^action\.ya?ml$/.test(e.name))) out.push(p);
    }
  };
  try { walk(root); } catch (e) { throw new InputError(`cannot read ${root}: ${e.code || e.message}`); }
  return out.sort();
}

const KEY = /^(?:"[^"\\]*"|'[^']*'|[\w$./(<][^"'#[\]{}&*!?|>%@`,:\\]*)\s*:(?:\s+|$)/;
const TOKEN = /\s+(?:#.*)?|([[{])|([\]}])|[,:]|"(?:[^"\\]|\\.)*"|'(?:[^']|'')*'|[^\s,[\]{}"'#:&*!?|>%@`](?:[^\s,[\]{}:]|:(?![\s,[\]{}]|$)|\s+(?![\s#]))*/y;
const UNUSUAL = 'written in an unusual way, which can hide an action. Write it the plain way, with quoted text on one line';

// Reads one line outside text blocks. `depth`: how many brackets are open before it. `text`: the line before ended
// in text, which may go on. Returns both after it, { block: column } if a text block starts, or null for anything but the ordinary forms.
function readLine(l, { depth, text }) {
  let s = l, value = false;
  if (!depth) {
    if (/^---\s*(?:#.*)?$/.test(l)) return { depth };
    const dashes = l.match(/^\s*(?:-(?:\s+|$))*/)[0];
    s = l.slice(dashes.length).replace(/^&[\w-]+(?:\s+|$)/, '');
    let block = l.length - s.length;
    const key = s.match(KEY);
    if (key) s = s.slice(key[0].length).replace(/^&[\w-]+(?:\s+|$)/, '');
    else block = dashes.lastIndexOf('-');
    if (/^(?:#.*)?$/.test(s) || /^\*[\w-]+\s*(?:#.*)?$/.test(s)) return { depth };
    if (/^[|>][+-]?\d?[+-]?\s*(?:#.*)?$/.test(s)) return block < 0 ? null : { depth, block };
    // Plain text. A colon in it means the key was not one this knows.
    if (!/^["'[{]/.test(s)) return /^[\]}&*!?|>%@`,:]/.test(s) || /:(?:\s|$)/.test(s.replace(/\s#.*$/, '')) ? null : { depth };
  } else if (/^\s*:/.test(l)) return null;
  TOKEN.lastIndex = 0;
  while (TOKEN.lastIndex < s.length) {
    const m = TOKEN.exec(s);
    if (!m || (text && depth && /^["']/.test(m[0])) || (value && !depth && !/^\s/.test(m[0])) || (depth && /^".*\\/.test(m[0]))) return null;
    value = value || !/^\s/.test(m[0]);
    if (!/^\s/.test(m[0])) text = !/^[[{\]},:]/.test(m[0]);
    depth += m[1] ? 1 : m[2] ? -1 : 0;
    if (depth < 0) return null;
  }
  return { depth, text: text && depth > 0 };
}

// Every use in one file: { line, what, comment } or { line, what, odd: why it can't be read }.
function usesIn(text) {
  const out = [];
  let state = { depth: 0 }, block = -1; // block: the column of the key whose text block (`run: |`) we are in
  // GitHub's YAML reader also ends lines at these characters.
  text.replace(/^\uFEFF/, '').split(/\r\n|[\r\n\x85\u2028\u2029]/).forEach((l, i) => {
    const column = l.search(/\S/), line = i + 1;
    if (column < 0) return;
    if (column <= block) block = -1;
    const inBlock = block >= 0, comment = /^\s*#/.test(l);
    for (const m of comment ? [] : l.matchAll(USES)) {
      const what = m[2];
      if (inBlock && !/^[^\s@]+\/[^\s@]+@\S/.test(what)) continue; // text of a script
      const rest = l.slice(m.index + m[0].length).match(/^\s*(?:#\s*(.*))?$/);
      if (/^[!&*|>\\]|^$/.test(what)) out.push({ line, what: what || 'uses', odd: 'written in a way this script does not read. Put the action on the same line, in plain text' });
      else out.push({ line, what, comment: rest && rest[1] });
    }
    if (inBlock || comment) return;
    const read = readLine(l, state);
    if (!read) out.push({ line, what: l.trim().slice(0, 60), odd: UNUSUAL });
    state = read || { depth: 0 };
    if (read && read.block !== undefined) block = read.block;
  });
  return out;
}

// A local action must be a plain file in this repository that `files` has read.
function localProblem(root, what, found) {
  const target = path.resolve(root, what), real = fs.realpathSync(root);
  const file = /\.ya?ml$/.test(what) ? target : ['action.yml', 'action.yaml'].map((n) => path.join(target, n)).find((f) => fs.existsSync(f));
  if (!file || !found.includes(file)) return 'a local action this script could not find. Everything under node_modules is left out too';
  return fs.realpathSync(file) === path.join(real, path.relative(root, file)) ? null : 'a link to another file, which was not checked';
}

function tagsOnGitHub(repo) {
  return new Promise((resolve, reject) => {
    execFile('git', ['ls-remote', '--tags', '--', `https://github.com/${repo}`], { encoding: 'utf8', timeout: 60000, maxBuffer: 1 << 26, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } }, (e, out) => (e ? reject(new Error('git could not read its tags')) : resolve(out)));
  });
}

// An annotated tag is listed twice; the line ending in ^{} holds the commit.
function parseTags(text) {
  const tags = new Map();
  for (const m of text.matchAll(/^([0-9a-f]{40})\trefs\/tags\/(\S+?)(\^\{\})?$/gm)) if (m[3] || !tags.has(m[2])) tags.set(m[2], m[1]);
  return tags;
}

// Returns { problem } or { note } or nothing.
function judge(sha, comment, tags) {
  const mine = [...tags].filter(([, c]) => c === sha).map(([t]) => t);
  const said = ((comment || '').match(/(?:^|[\s=@])(v?\d[\w.+-]*)/) || [])[1];
  if (!said) return mine.length ? null : { problem: 'no version tag points to this commit. It may come from a fork or an unreleased branch' };
  if (tags.get(said) === sha) return null;
  if (!tags.has(said)) return { problem: `there is no tag ${said}${mine.length ? `; this commit is ${mine.join(', ')}` : ', and no tag points to this commit'}` };
  if (/^v?\d+(\.\d+)?$/.test(said) && mine.some((t) => t.startsWith(`${said}.`))) return { note: `${said} has moved to a newer version; the pin still points to ${mine.join(', ')}` };
  return { problem: `${said} is ${tags.get(said).slice(0, 12)}, but ${mine.length ? `this commit is ${mine.join(', ')}` : 'no tag points to this commit'}. The tag was moved or the comment is wrong` };
}

async function main(argv, { say, tags = tagsOnGitHub }) {
  const allow = [];
  let root;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--allow' && argv[i + 1]) allow.push(argv[++i]);
    else if (argv[i].startsWith('--') || root) throw new InputError(`unexpected argument: ${argv[i]}`);
    else root = argv[i];
  }
  root = path.resolve(root || '.');
  const found = files(root);
  if (!found.length) throw new InputError(`${root} has no workflows or action.yml, so there is nothing to check.`);

  const uses = found.flatMap((f) => usesIn(readText(f)).map((u) => ({ ...u, at: `${path.relative(root, f).split(path.sep).join('/')}:${u.line}` })));
  const problems = [], notes = [], repos = new Map();
  for (const f of found) if (fs.lstatSync(f).isSymbolicLink()) problems.push([{ at: path.relative(root, f), what: 'workflow' }, 'a link to another file']);
  for (const u of uses) {
    const m = u.what.match(/^([A-Za-z0-9][\w-]*\/[A-Za-z0-9_.][\w.-]*)((?:\/[\w.-]+)*)@([\w./-]+)$/);
    if (u.odd) problems.push([u, u.odd]);
    else if (u.what.startsWith('./')) { const why = localProblem(root, u.what, found); if (why) problems.push([u, why]); }
    else if (u.what.startsWith('docker://')) { if (!/@sha256:[0-9a-f]{64}$/.test(u.what)) problems.push([u, 'not pinned to a digest, so its contents can change']); }
    else if (!m || u.what.includes('..')) problems.push([u, 'not a form this script understands']);
    else if (!/^[0-9a-f]{40}$/.test(m[3])) problems.push([u, 'not pinned to a commit, so whoever controls the tag or branch can change what runs']);
    else repos.set(m[1], [...(repos.get(m[1]) || []), { ...u, sha: m[3] }]);
  }
  const queue = [...repos];
  await Promise.all(Array.from({ length: 8 }, async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      let known;
      try { known = parseTags(await tags(next[0])); } catch (e) { for (const u of next[1]) problems.push([u, `could not be checked: ${e.message}`]); continue; }
      for (const u of next[1]) {
        const r = judge(u.sha, u.comment, known);
        if (r) (r.problem ? problems : notes).push([u, r.problem || r.note]);
      }
    }
  }));

  const text = (rows) => rows.map(([u, why]) => `${u.at}: ${u.what}: ${why}`).sort();
  const open = problems.filter(([u]) => !allow.includes(u.what));
  say(`GitHub Actions: ${uses.length} use(s) in ${found.length} file(s), ${repos.size} repositories asked for their tags`);
  show('  Note', text(notes), say);
  show('Accepted with --allow', text(problems.filter(([u]) => allow.includes(u.what))), say);
  show('NEEDS A PERSON', text(open), say);
  say(open.length ? 'RESULT: do not merge until a person has looked at these' : 'RESULT: nothing to stop for in what was checked');
  return open.length ? 1 : 0;
}

module.exports = { main };

if (require.main === module) {
  main(process.argv.slice(2), { say: (l) => console.log(l) }).then((code) => { process.exitCode = code; }, (e) => {
    if (!(e instanceof InputError)) throw e;
    console.error(`${plain(e.message)}\n${USAGE}`);
    process.exitCode = 2;
  });
}
