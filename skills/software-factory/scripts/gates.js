'use strict';

// The gates the engine judges itself: it runs the commands in the story's own worktree, on committed code, and
// records the result against the id of that code. Nothing here takes an agent's word for a check.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { Refused, REVIEWS, FINISHED, apply, passed, settle } = require('./state');
const { git, hasRef, detectChecks } = require('./repo');

const short = (state) => `factory/${state.run}/`;
const integrationBranch = (state) => state.config.git.integration.replace('{run}', state.run);
const branchOf = (state, story) => `${short(state)}${story.id}${story.attempt > 1 ? `-a${story.attempt}` : ''}`;
const treesDir = (where, state) => path.join(path.dirname(where.main), `${path.basename(where.main)}-factory`, state.run);
const worktreeOf = (where, state, story) => path.join(treesDir(where, state), path.basename(branchOf(state, story)));

// Runs one command without a shell and appends its output to the log.
// shortcut: a timeout ends the command but not programs it left running, use process groups if that bites
function runCommand(command, cwd, log, minutes) {
  const argv = Array.isArray(command) ? command : command.trim().split(/\s+/);
  const label = argv.join(' ');
  // npm and friends are .cmd files on Windows, which only start through a shell; refuse what cmd.exe would parse.
  const shell = process.platform === 'win32' && ['npm', 'npx', 'pnpm', 'yarn', 'bun'].includes(argv[0]);
  if (shell && argv.some((a) => !/^[\w@+=:,./\\-]+$/.test(a))) throw new Refused(`"${label}" has characters cmd.exe would interpret`);
  fs.mkdirSync(path.dirname(log), { recursive: true });
  const fd = fs.openSync(log, 'a');
  try {
    fs.writeSync(fd, `$ ${label}\n`);
    // CI=true keeps test runners from starting in watch mode.
    const r = spawnSync(argv[0], argv.slice(1), { cwd, shell, stdio: ['ignore', fd, fd], env: { ...process.env, CI: 'true' }, timeout: minutes * 60000 });
    if (r.error && r.error.code !== 'ETIMEDOUT') throw new Refused(`could not start ${argv[0]} (${r.error.message})`);
    const exit = r.status === null ? 124 : r.status;
    fs.writeSync(fd, `\n[exit ${exit}]\n`);
    return { label, exit, timedOut: r.status === null };
  } finally {
    fs.closeSync(fd);
  }
}

function runAll(commands, cwd, log, minutes) {
  return commands
    .map((c) => runCommand(c, cwd, log, minutes))
    .filter((r) => r.exit !== 0)
    .map((r) => (r.timedOut ? `${r.label} did not finish in ${minutes} minutes` : `${r.label} exited ${r.exit}`));
}

const NOTES = ['.planning', '.handoff'];

function requireClean(dir) {
  const dirty = git(['status', '--porcelain', '-uall', '--', '.', ...NOTES.map((n) => `:!${n}`)], dir);
  if (dirty) throw new Refused(`uncommitted changes in ${dir}; commit them first:\n${dirty}`);
}

// The id of the committed code. Planning and handoff notes are left out: writing evidence is not a code change.
function codeTree(dir) {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'kl-factory-tree-'));
  try {
    const env = { GIT_INDEX_FILE: path.join(scratch, 'index') };
    git(['read-tree', 'HEAD'], dir, env);
    git(['rm', '-r', '-q', '-f', '--cached', '--ignore-unmatch', '--', ...NOTES], dir, env);
    return git(['write-tree'], dir, env);
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}

function blobAt(dir, file) {
  try {
    return git(['rev-parse', '--verify', '--quiet', `HEAD:${file}`], dir);
  } catch {
    return null;
  }
}

// Locked tests that are not what they were when locked, for this story and every story already integrated.
function lockProblems(state, story, dir) {
  const want = {};
  const done = Object.values(state.stories).filter((s) => FINISHED.includes(s.state)).sort((a, b) => a.gates.integration.at - b.gates.integration.at);
  for (const s of [...done, story]) for (const [file, blob] of Object.entries(s.locks.files)) want[file] = { blob, by: s.id };
  return Object.entries(want)
    .filter(([file, w]) => blobAt(dir, file) !== w.blob)
    .map(([file, w]) => `${file} changed since ${w.by} locked it`);
}

function logFile(store, name) {
  return path.join(store.dir, 'logs', `${name}-${new Date().toISOString().replace(/[:.]/g, '')}.log`);
}

// The story's own branch and folder, starting from the work integrated so far.
function openWorktree({ store, where, state, story }) {
  const branch = branchOf(state, story);
  const dir = worktreeOf(where, state, story);
  const integration = integrationBranch(state);
  if (!hasRef(integration, where.main)) git(['branch', '--no-track', integration, state.base], where.main);
  if (!fs.existsSync(dir)) git(['worktree', 'add', '-q', ...(hasRef(branch, where.main) ? [dir, branch] : ['--no-track', '-b', branch, dir, integration])], where.main);
  const ready = path.join(store.dir, 'ready', path.basename(dir));
  if (!fs.existsSync(ready)) {
    const log = logFile(store, `${story.id}-setup`);
    const failures = runAll(state.config.setup, dir, log, state.config.budget.storyMinutes);
    if (failures.length) throw new Refused(`setup failed in ${dir}: ${failures.join('; ')} (see ${log}). ${story.id} is still yours; run "worktree ${story.id}" to try again`);
    fs.mkdirSync(path.dirname(ready), { recursive: true });
    fs.writeFileSync(ready, '');
  }
  return { branch, worktree: dir };
}

function lockTests({ store, state, story, dir, files, command, owner, reason }) {
  requireClean(dir);
  const blobs = {};
  for (const f of files) {
    blobs[f] = blobAt(dir, f);
    if (!blobs[f]) throw new Refused(`${f} is not committed on ${branchOf(state, story)}`);
  }
  const { exit } = runCommand(command, dir, logFile(store, `${story.id}-lock`), state.config.budget.storyMinutes);
  if ([126, 127].includes(exit)) throw new Refused(`${command[0]} could not run the tests (exit ${exit})`);
  return store.transact(() => [{ type: 'locked', by: 'engine', story: story.id, owner, files: blobs, command, exit, commit: git(['rev-parse', 'HEAD'], dir), reason }]).state;
}

// Locked tests, the project's checks and the story's own tests, on the code in dir.
function judge(state, story, dir, log) {
  const failures = lockProblems(state, story, dir);
  failures.push(...runAll([...state.checks, story.locks.command], dir, log, state.config.budget.storyMinutes));
  return failures;
}

function checksGate({ store, state, story, dir, owner }) {
  requireClean(dir);
  // A new project has no checks when it is signed; the story that sets them up fixes them for the rest.
  if (!state.checks.length) {
    const found = detectChecks(dir);
    if (!found.length) throw new Refused('this project has no build, lint or test command yet; set them up in this story, or list them under checks in factory.json');
    state = store.transact(() => [{ type: 'checks', by: 'engine', checks: found }]).state;
  }
  const tree = codeTree(dir);
  const commit = git(['rev-parse', 'HEAD'], dir);
  const log = logFile(store, `${story.id}-checks`);
  const failures = judge(state, story, dir, log);
  requireClean(dir);
  if (codeTree(dir) !== tree) throw new Refused('the code changed while the checks ran; run them again');
  store.transact(() => [{ type: 'gate', by: 'engine', story: story.id, owner, gate: 'checks', result: failures.length ? 'fail' : 'pass', tree, commit, command: state.checks, evidence: log }]);
  return { ok: !failures.length, gate: 'checks', failures, evidence: log };
}

// A gate a reviewer judged. The engine ties it to the code and to the file that holds the reasons.
function reviewGate({ store, state, story, dir, owner, gate, result, evidence }) {
  if (!evidence || !fs.existsSync(path.resolve(dir, evidence))) throw new Refused(`the ${gate} gate needs --evidence, a file in ${dir} with what was checked`);
  let tree = null;
  if (gate !== 'plan') {
    requireClean(dir);
    tree = codeTree(dir);
  }
  store.transact(() => [{ type: 'gate', by: 'agent', story: story.id, owner, gate, result, tree, commit: git(['rev-parse', 'HEAD'], dir), evidence }]);
  return { ok: result === 'pass', gate, failures: result === 'pass' ? [] : [`see ${evidence}`], evidence };
}

// Merges in a scratch worktree, checks the result, and only then moves the integration branch forward.
function integrate({ store, where, state, story, dir, owner }) {
  requireClean(dir);
  const tree = codeTree(dir);
  if (story.state !== 'reviewing') throw new Refused(`${story.id} is ${story.state}; it is integrated after its reviews`);
  for (const g of ['checks', ...REVIEWS]) if (!passed(story, g, tree)) throw new Refused(`${story.id}: the ${g} gate has not passed on this code`);
  const branch = integrationBranch(state);
  const ref = `refs/heads/${branch}`;
  if (git(['worktree', 'list', '--porcelain'], where.main).split('\n').includes(`branch ${ref}`)) throw new Refused(`${branch} is checked out in a worktree; close that first`);
  const before = git(['rev-parse', ref], where.main);
  const log = logFile(store, `${story.id}-integration`);
  const scratch = path.join(treesDir(where, state), `merge-${story.id}-${process.pid}`);
  git(['worktree', 'add', '-q', '--detach', scratch, ref], where.main);
  let failures;
  let commit;
  try {
    try {
      git(['merge', '-q', '--no-ff', '-m', `Merge ${story.id}: ${story.title}`, branchOf(state, story)], scratch);
    } catch (e) {
      const files = git(['diff', '--name-only', '--diff-filter=U'], scratch).split('\n').filter(Boolean);
      if (!files.length) throw e;
      failures = files.map((f) => `merge conflict in ${f}`);
    }
    if (!failures) {
      commit = git(['rev-parse', 'HEAD'], scratch);
      failures = runAll(state.config.setup, scratch, log, state.config.budget.storyMinutes);
      if (!failures.length) failures = judge(state, story, scratch, log);
    }
  } finally {
    git(['worktree', 'remove', '--force', scratch], where.main);
  }
  const gate = { type: 'gate', by: 'engine', story: story.id, owner, gate: 'integration', tree, commit, command: state.checks, evidence: log };
  if (failures.length) {
    const reason = `integration: ${failures.join('; ')}`;
    const after = store.transact((s) => reopen(s, { ...gate, result: 'fail', at: Date.now() }, reason)).state;
    return { ok: false, story: story.id, state: after.stories[story.id].state, failures, evidence: log };
  }
  // Make sure the claim is still ours before the branch moves. If we are killed after it moved, running this
  // again finds nothing left to merge and records the result.
  store.transact(() => [{ type: 'heartbeat', by: 'engine', story: story.id, owner }]);
  git(['update-ref', '-m', `factory: ${story.id}`, ref, commit, before], where.main);
  store.transact(() => [{ ...gate, result: 'pass' }, { type: 'moved', by: 'engine', story: story.id, owner, to: 'integrated', tree, commit }]);
  let note;
  try {
    git(['worktree', 'remove', dir], where.main);
  } catch (e) {
    note = `the worktree ${dir} was kept: ${e.message}`;
  }
  return { ok: true, story: story.id, state: 'integrated', commit, note };
}

// Back to building, or a failed attempt when the review rounds are used up.
function reopen(s, gate, reason) {
  const base = { type: 'moved', by: 'engine', at: gate.at, story: gate.story, owner: gate.owner, reason };
  const judged = apply(s, gate);
  try {
    apply(judged, { ...base, to: 'building' });
    return [gate, { ...base, to: 'building' }];
  } catch (e) {
    if (!(e instanceof Refused)) throw e;
    const failed = { ...base, to: 'failed' };
    return [gate, failed, ...settle(apply(judged, failed)).map((x) => ({ ...x, by: 'engine' }))];
  }
}

module.exports = { openWorktree, worktreeOf, branchOf, integrationBranch, codeTree, requireClean, lockTests, checksGate, reviewGate, integrate };
