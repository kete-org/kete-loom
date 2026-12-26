'use strict';

// The GitHub Action in this folder: runs lock-diff on every lockfile and action-check on the workflows.
// Exit codes: 0 nothing to stop for, 1 needs a person, 2 could not check.

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const SCRIPTS = path.join(__dirname, '..', '..', 'skills', 'sbom-supply-chain', 'scripts');
const { InputError, plain, readText } = require(path.join(SCRIPTS, 'packages.js'));
const lockDiff = require(path.join(SCRIPTS, 'lock-diff.js'));
const actionCheck = require(path.join(SCRIPTS, 'action-check.js'));

// go.sum, not go.mod: it has the hashes.
const LOCK = /(^|\/)(package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|yarn\.lock|uv\.lock|poetry\.lock|Cargo\.lock|go\.sum|requirements[^/]*\.txt|requirements\/[^/]+\.txt)$/;
// Lockfiles nothing here can read. A change to one needs a person.
const UNREAD = /(^|\/)(bun\.lockb?|deno\.lock|Pipfile\.lock|pdm\.lock|pylock[^/]*\.toml|Gemfile\.lock|composer\.lock|packages\.lock\.json|gradle\.lockfile|pubspec\.lock|Podfile\.lock|Package\.resolved|mix\.lock)$/;
const lines = (v) => String(v || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
const flags = (name, values) => values.flatMap((v) => [name, v]);

// Requirements files include others, under any name. Returns { kinds: Map(file -> requirements | constraints), missed }.
function included(cwd, files, tracked) {
  const kinds = new Map(), missed = new Set(), queue = files.filter((f) => /\.(txt|in)$/.test(f)).map((f) => [f, 'requirements']);
  for (const [f, kind] of queue) {
    if (kinds.get(f) === 'requirements' || kinds.get(f) === kind) continue;
    kinds.set(f, kind);
    for (const m of readText(path.resolve(cwd, f)).replace(/\\\r?\n/g, ' ').matchAll(/^[ \t]*--?(?!require-hashes|config|cert|client)([rc])[a-z]*[ \t=]*(.+)$/gm)) {
      const name = m[2].replace(/\s#.*$/, '').trim().replace(/^(["'])(.*)\1$/, '$2'), target = path.posix.join(path.posix.dirname(f), name);
      if (tracked.includes(target)) queue.push([target, m[1] === 'c' ? 'constraints' : kind]);
      else missed.add(name);
    }
  }
  return { kinds, missed };
}

async function run(env, { cwd, say, fetch, now, tags }) {
  const list = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 28 }).split('\0').filter((f) => f && !/(^|\/)node_modules\//.test(f));
  const base = (env.INPUT_BASE || '').trim(), allow = flags('--allow', lines(env.INPUT_ALLOW));
  let worst = 0, checked = 0;
  const step = async (title, work) => {
    say(`\n== ${plain(title)}`);
    checked++;
    try { worst = Math.max(worst, await work()); } catch (e) {
      if (!(e instanceof InputError)) throw e;
      say(`COULD NOT CHECK: ${plain(e.message)}`);
      worst = 2;
    }
  };

  const chosen = lines(env.INPUT_LOCKFILES), tracked = list('ls-files', '-z'), found = chosen.length ? chosen : tracked.filter((f) => LOCK.test(f));
  const { kinds, missed } = included(cwd, found, tracked), locks = [...new Set([...found, ...kinds.keys()])];
  if (!base || base.startsWith('-')) { say('COULD NOT CHECK: set `base` to a branch, tag or commit. It is only known by itself on pull requests.'); return 2; }
  for (const f of locks) {
    await step(f, () => lockDiff.main(['--lock', path.resolve(cwd, f), '--base', base, '--lookup', '--min-age', env.INPUT_MIN_AGE || '3', ...(kinds.has(f) ? ['--as', kinds.get(f)] : []), ...flags('--private', lines(env.INPUT_PRIVATE)), ...allow], { say, fetch, now }));
  }
  for (const f of missed) say(`\nNot checked: ${plain(f)}, which a requirements file includes. It is not a file in this repository.`);
  let gone = [], unread = [];
  try {
    const changed = (filter) => list('diff', '--name-only', '--no-renames', `--diff-filter=${filter}`, '-z', `${base}...HEAD`, '--');
    gone = changed('D').filter((f) => LOCK.test(f));
    if (!chosen.length) unread = changed('AMT').filter((f) => UNREAD.test(f));
  } catch {
    say(`COULD NOT CHECK for deleted lockfiles: git cannot compare with ${plain(base)}. Check out with fetch-depth: 0.`);
    worst = 2;
  }
  for (const f of gone) await step(f, async () => { say(`NEEDS A PERSON: ${plain(f)} was deleted, so nothing says which versions get installed.`); return 1; });
  for (const f of unread) await step(f, async () => { say(`NEEDS A PERSON: ${plain(f)} changed, and this action cannot read that kind of lockfile. To leave it out, list the ones to check in \`lockfiles\`.`); return 1; });
  if (env.INPUT_ACTIONS !== 'false' && fs.existsSync(path.join(cwd, '.github', 'workflows'))) await step('GitHub Actions', () => actionCheck.main([cwd, ...allow], { say, tags }));

  if (!checked) { say('COULD NOT CHECK: found no lockfile this action can read, and no workflows.'); return 2; }
  return worst;
}

module.exports = { run };

if (require.main === module) {
  const said = [];
  run(process.env, { cwd: process.cwd(), say: (l) => { said.push(l); console.log(l); }, fetch: globalThis.fetch, now: Date.now() }).then((code) => {
    // Indented, not fenced: a package name cannot close the block.
    if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `## Dependency check\n\n${said.join('\n').split('\n').map((l) => `    ${l}`).join('\n')}\n`);
    process.exitCode = code;
  });
}
