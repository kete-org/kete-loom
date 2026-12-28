'use strict';

// The gates the engine judges itself: it runs the commands in the story's own worktree, on committed code, and
// records the result against the id of that code. Nothing here takes an agent's word for a check.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { Refused, FINISHED, RELEASE, apply, finishedIn, passed, settle } = require('./state');
const { git, hasRef, detectChecks, withoutTracker } = require('./repo');

const short = (state) => `factory/${state.run}/`;
const integrationBranch = (state) => state.config.git.integration.replace('{run}', state.run);
const branchOf = (state, story) => `${short(state)}${story.id}${story.attempt > 1 ? `-a${story.attempt}` : ''}`;
const treesDir = (where, state) => path.join(path.dirname(where.main), `${path.basename(where.main)}-factory`, state.run);
const worktreeOf = (where, state, story) => path.join(treesDir(where, state), path.basename(branchOf(state, story)));

// How to start a program on Windows, or null when there is none. npm, mvn and many others are .cmd files, which
// only start through a shell, and a shell reports an unknown program as an ordinary failure.
function windowsProgram(program, cwd, env) {
  const dirs = /[\\/]/.test(program) ? [cwd] : (env.PATH || '').split(path.delimiter).filter(Boolean);
  for (const dir of dirs) {
    for (const ext of /\.(exe|com|cmd|bat)$/i.test(program) ? [''] : ['.exe', '.com', '.cmd', '.bat']) {
      if (fs.existsSync(path.resolve(dir, program + ext))) return { shell: /\.(cmd|bat)$/i.test(program + ext) };
    }
  }
  return null;
}

// Runs one command without a shell and appends its output to the log.
// shortcut: a timeout ends the command but not programs it left running, use process groups if that bites
function runCommand(command, cwd, log, minutes) {
  const argv = Array.isArray(command) ? command : command.trim().split(/\s+/);
  const label = argv.join(' ');
  const found = process.platform === 'win32' ? windowsProgram(argv[0], cwd, process.env) : { shell: false };
  if (!found) throw new Refused(`could not start ${argv[0]} (not found)`);
  const { shell } = found;
  if (shell && argv.some((a) => !/^[\w@+=:,./\\-]+$/.test(a))) throw new Refused(`"${label}" has characters cmd.exe would interpret`);
  fs.mkdirSync(path.dirname(log), { recursive: true });
  const fd = fs.openSync(log, 'a');
  try {
    fs.writeSync(fd, `$ ${label}\n`);
    // CI=true keeps test runners from starting in watch mode.
    const r = spawnSync(shell ? argv[0].replace(/\//g, '\\') : argv[0], argv.slice(1), { cwd, shell, stdio: ['ignore', fd, fd], env: { ...withoutTracker(process.env), CI: 'true' }, timeout: minutes * 60000, killSignal: 'SIGKILL' });
    const timedOut = Boolean(r.error) && r.error.code === 'ETIMEDOUT';
    if (r.error && !timedOut) throw new Refused(`could not start ${argv[0]} (${r.error.message})`);
    const exit = timedOut || r.status === null ? 124 : r.status;
    fs.writeSync(fd, `\n[exit ${exit}]\n`);
    return { label, exit, timedOut };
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

const dirtyFiles = (dir) => git(['status', '--porcelain', '-uall', '--', '.', ...NOTES.map((n) => `:!${n}`)], dir);

function requireClean(dir) {
  const dirty = dirtyFiles(dir);
  if (dirty) throw new Refused(`uncommitted changes in ${dir}; commit them first:\n${dirty}`);
}

// The id of the committed code. Planning and handoff notes are left out: writing evidence is not a code change.
function codeTree(dir, commit = 'HEAD') {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'kl-factory-tree-'));
  try {
    const env = { GIT_INDEX_FILE: path.join(scratch, 'index') };
    git(['read-tree', commit], dir, env);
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

// Whether the code in dir was built on this commit.
function builtOn(dir, commit) {
  try {
    git(['merge-base', '--is-ancestor', commit, 'HEAD'], dir);
    return true;
  } catch {
    return false;
  }
}

// Locked tests that are not what they were when locked, for this story and every integrated story this code was built
// on. One that was integrated meanwhile is not in it yet; its tests come in with the merge and are compared there.
function lockProblems(state, dir, story) {
  const want = {};
  const done = Object.values(state.stories).filter((s) => FINISHED.includes(s.state) && builtOn(dir, s.commit)).sort((a, b) => a.gates.integration.at - b.gates.integration.at);
  for (const s of [...done, ...(story ? [story] : [])]) for (const [file, blob] of Object.entries(s.locks.files)) want[file] = { blob, by: s.id };
  return Object.entries(want)
    .filter(([file, w]) => blobAt(dir, file) !== w.blob)
    .map(([file, w]) => `${file} changed since ${w.by} locked it`);
}

function logFile(store, name) {
  return path.join(store.dir, 'logs', `${name}-${new Date().toISOString().replace(/[:.]/g, '')}.log`);
}

// Every finished story has to be on the integration branch. In another clone the branch may not be there yet,
// and starting it again from the base would build on code that lacks them.
function requireIntegrated(where, state) {
  const branch = integrationBranch(state);
  for (const s of Object.values(state.stories).filter((x) => FINISHED.includes(x.state))) {
    let there = false;
    try {
      git(['merge-base', '--is-ancestor', s.commit, `refs/heads/${branch}`], where.main);
      there = true;
    } catch { /* not an ancestor, or this clone lacks the commit or the branch */ }
    if (!there) throw new Refused(`${s.id} is integrated, but its commit is not on ${branch} here; fetch that branch first`);
  }
}

// The story's own branch and folder, starting from the work integrated so far.
function openWorktree({ store, where, state, story }) {
  const branch = branchOf(state, story);
  const dir = worktreeOf(where, state, story);
  const integration = integrationBranch(state);
  if (!hasRef(integration, where.main)) git(['branch', '--no-track', integration, state.base], where.main);
  const ready = path.join(store.dir, 'ready', path.basename(dir));
  if (!fs.existsSync(dir)) {
    fs.rmSync(ready, { force: true });
    // A folder that was deleted by hand is still on git's list.
    const known = git(['worktree', 'list', '--porcelain'], where.main).split('\n').find((l) => l.startsWith('worktree ') && path.resolve(l.slice(9)) === dir);
    if (known) git(['worktree', 'remove', '--force', dir], where.main);
    git(['worktree', 'add', '-q', ...(hasRef(branch, where.main) ? [dir, branch] : ['--no-track', '-b', branch, dir, integration])], where.main);
  }
  if (!fs.existsSync(ready)) {
    const log = logFile(store, `${story.id}-setup`);
    const failures = runAll(state.config.setup, dir, log, state.config.budget.storyMinutes);
    if (failures.length) throw new Refused(`setup failed in ${dir}: ${failures.join('; ')} (see ${log}). ${story.id} is still yours; run "worktree ${story.id}" to try again`);
    fs.mkdirSync(path.dirname(ready), { recursive: true });
    fs.writeFileSync(ready, '');
  }
  return { branch, worktree: dir };
}

function lockTests({ store, state, story, dir, files, command, owner, reason, setup }) {
  requireClean(dir);
  const blobs = {};
  for (const f of files) {
    blobs[f] = blobAt(dir, f);
    if (!blobs[f]) throw new Refused(`${f} is not committed on ${branchOf(state, story)}`);
  }
  const { exit } = runCommand(command, dir, logFile(store, `${story.id}-lock`), state.config.budget.storyMinutes);
  if ([126, 127].includes(exit)) throw new Refused(`${command[0]} could not run the tests (exit ${exit})`);
  // Code written before its tests are locked was not driven by them. Setting up a new project may need some, so ask why.
  if (exit !== 0 && story.state === 'planned' && !reason && !setup) {
    const changed = git(['diff', '--name-only', `${integrationBranch(state)}...HEAD`, '--', '.', ...NOTES.map((n) => `:!${n}`)], dir).split('\n').filter((f) => f && !files.includes(f));
    if (changed.length) throw new Refused(`other files changed before the tests were locked: ${changed.join(', ')}. Lock them too if they belong to the tests, take them out, or say why with --setup`);
  }
  return store.transact(() => [{ type: 'locked', by: 'engine', story: story.id, owner, files: blobs, command, exit, commit: git(['rev-parse', 'HEAD'], dir), reason, setup }]).state;
}

// Locked tests, the project's checks and the story's own tests, on the code in dir.
function judge(state, story, dir, log) {
  const failures = lockProblems(state, dir, story);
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
  const commit = git(['rev-parse', 'HEAD'], dir);
  const tree = codeTree(dir, commit);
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
  const commit = git(['rev-parse', 'HEAD'], dir);
  let tree = null;
  if (gate !== 'plan') {
    requireClean(dir);
    tree = codeTree(dir, commit);
  }
  store.transact(() => [{ type: 'gate', by: 'agent', story: story.id, owner, gate, result, tree, commit, evidence }]);
  return { ok: result === 'pass', gate, failures: result === 'pass' ? [] : [`see ${evidence}`], evidence };
}

// Merges in a scratch worktree, checks the result, and only then moves the integration branch forward.
function integrate({ store, where, state, story, dir, owner, contractNow }) {
  requireClean(dir);
  // From here on this commit is meant, not whatever the branch name points at later.
  const reviewed = git(['rev-parse', 'HEAD'], dir);
  const tree = codeTree(dir, reviewed);
  if (story.state !== 'reviewing') throw new Refused(`${story.id} is ${story.state}; it is integrated after its checks`);
  if (!passed(story, 'checks', tree)) throw new Refused(`${story.id}: the checks gate has not passed on this code`);
  requireIntegrated(where, state);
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
      git(['merge', '-q', '--no-ff', '-m', `Merge ${story.id}: ${story.title}`, reviewed], scratch);
    } catch (e) {
      const files = git(['diff', '--name-only', '--diff-filter=U'], scratch).split('\n').filter(Boolean);
      if (!files.length) throw e;
      failures = files.map((f) => `merge conflict in ${f}`);
    }
    if (!failures) {
      commit = git(['rev-parse', 'HEAD'], scratch);
      const { integration: earlier } = story.gates;
      if (codeTree(scratch, commit) === tree && !(earlier && earlier.result === 'fail')) {
        // Nothing else came in meanwhile, so this is the code the checks just passed on. What only works in the story's
        // own folder comes out in the release's clean clone. A story that failed here once has to pass here.
        failures = [];
        fs.mkdirSync(path.dirname(log), { recursive: true });
        fs.writeFileSync(log, `The merge gives the code that was checked before, ${tree}. See ${story.gates.checks.evidence}\n`);
      } else {
        failures = runAll(state.config.setup, scratch, log, state.config.budget.storyMinutes);
        if (!failures.length) failures = judge(state, story, scratch, log);
      }
      const dirty = dirtyFiles(scratch);
      if (dirty) failures.push(`the checks changed files, so they passed on code that is not committed: ${dirty.replace(/\s*\n\s*/g, ', ')}`);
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
  // The branch moves under the run's lock, after every rule has been checked and just before the record is
  // written. If we are killed in between, running this again finds nothing left to merge and records the result.
  store.transact((s) => {
    const at = Date.now();
    const events = [{ ...gate, at, result: 'pass' }, { type: 'moved', by: 'engine', at, story: story.id, owner, to: 'integrated', tree, commit, contract: contractNow() }];
    events.reduce(apply, s);
    if (git(['rev-parse', ref], where.main) !== before) throw new Refused(`${branch} moved while ${story.id} was being checked; run integrate again`);
    git(['update-ref', '-m', `factory: ${story.id}`, ref, commit, before], where.main);
    return events;
  });
  let note;
  try {
    git(['worktree', 'remove', dir], where.main);
  } catch (e) {
    note = `the worktree ${dir} was kept: ${e.message}`;
  }
  return { ok: true, story: story.id, state: 'integrated', commit, note };
}

// What is integrated now: the commit, and the id of its code.
function head(where, state) {
  requireIntegrated(where, state);
  const commit = git(['rev-parse', `refs/heads/${integrationBranch(state)}`], where.main);
  return { commit, tree: codeTree(where.main, commit) };
}

// A fresh clone of the integrated work, as someone else would get it. It has no remote, so nothing can be pushed from it.
function candidate({ where, state }) {
  const { commit } = head(where, state);
  const trees = treesDir(where, state);
  fs.mkdirSync(trees, { recursive: true });
  for (const old of fs.readdirSync(trees).filter((d) => d.startsWith('candidate-'))) fs.rmSync(path.join(trees, old), { recursive: true, force: true });
  const dir = path.join(trees, `candidate-${commit.slice(0, 12)}`);
  git(['clone', '-q', '--no-hardlinks', '--single-branch', '--branch', integrationBranch(state), where.main, dir], where.main);
  git(['remote', 'remove', 'origin'], dir);
  return { candidate: dir, commit };
}

const MARKER = /(?:\/\/|#|\*|<!--|--)\s*(?:TODO|FIXME|XXX|HACK)\b|\b(?:TODO|FIXME|XXX|HACK)[:(]/;
// Unfinished work the run itself added. In Markdown a # is a heading, so only TODO: and TODO( count there.
function markers(dir, base, commit) {
  const found = [];
  let file = '';
  for (const l of git(['diff', '-U0', '--no-color', '--no-ext-diff', `${base}...${commit}`, '--', '.', ...NOTES.map((n) => `:!${n}`)], dir).split('\n')) {
    if (l.startsWith('+++ ')) file = l.slice(4).replace(/^b\//, '');
    else if (l.startsWith('+') && (/\.mdx?$/i.test(file) ? /\b(?:TODO|FIXME|XXX|HACK)[:(]/ : MARKER).test(l)) found.push(`unfinished work in ${file}: ${l.slice(1).trim().slice(0, 80)}`);
  }
  return found;
}

// Setup, checks and every locked test, on a fresh clone. Whether the README is enough to get there is the evaluator's part.
function cleanClone({ store, where, state, contract }) {
  const { tree } = head(where, state);
  const { candidate: dir, commit } = candidate({ where, state });
  const log = logFile(store, 'release-clean-clone');
  let failures;
  try {
    failures = [...lockProblems(state, dir), ...markers(where.main, state.base, commit)];
    const setup = runAll(state.config.setup, dir, log, state.config.budget.storyMinutes);
    const locked = finishedIn(state, RELEASE).map((id) => state.stories[id].locks.command);
    failures.push(...(setup.length ? setup : runAll([...state.checks, ...locked], dir, log, state.config.budget.storyMinutes)));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  return record(store, { by: 'engine', target: RELEASE, gate: 'clean-clone', result: failures.length ? 'fail' : 'pass', tree, commit, evidence: log, contract, reason: failures.join('; ') || undefined }, failures);
}

// The verdict of someone who used the product or read the whole result. `expected` lists the rows a pass has to show.
function judgeWhole({ store, where, state, target, gate, result, evidence, reason, expected, contract }) {
  const file = evidence && path.resolve(where.main, evidence);
  if (!file || !fs.existsSync(file)) throw new Refused(`the ${gate} gate needs --evidence, a file in ${where.main} with what was checked`);
  const text = fs.readFileSync(file, 'utf8');
  const { commit, tree } = head(where, state);
  if (!text.includes(commit.slice(0, 12))) throw new Refused(`${evidence} does not name the commit it judged (${commit.slice(0, 12)}); a verdict on other code does not count`);
  if (gate === 'product') {
    const rows = new Map([...text.matchAll(/^\|\s*([\w-]+)\s+((?:AC|H)\d+)\s*\|\s*(PASS|FAIL)\s*\|\s*([^|\s][^|]*)\|/gm)].map((m) => [`${m[1]} ${m[2]}`, m[3]]));
    const failed = [...rows].filter(([, v]) => v === 'FAIL').map(([k]) => k);
    if (result === 'fail' && !failed.length) throw new Refused(`${evidence} has no row that says FAIL`);
    if (result === 'pass' && failed.length) throw new Refused(`${evidence} says FAIL for ${failed.join(', ')}; that is not a pass`);
    const missing = expected.filter((k) => !rows.has(k));
    if (result === 'pass' && missing.length) throw new Refused(`${evidence} has no row with a verdict and evidence for ${missing.join(', ')}`);
    if (result === 'fail') reason ||= `${failed.join(', ')} failed`;
  }
  return record(store, { by: 'agent', target, gate, result, tree, commit, evidence, contract, reason }, result === 'pass' ? [] : [reason || `see ${evidence}`]);
}

function record(store, event, failures) {
  const { state } = store.transact(() => [{ type: 'judged', ...event }]);
  const { rounds, parked } = state.judged[event.target];
  return { ok: event.result === 'pass', target: event.target, gate: event.gate, failures, rounds, parked, evidence: event.evidence };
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

module.exports = { runCommand, windowsProgram, requireIntegrated, openWorktree, worktreeOf, branchOf, integrationBranch, codeTree, requireClean, lockTests, checksGate, reviewGate, integrate, candidate, cleanClone, judgeWhole };
