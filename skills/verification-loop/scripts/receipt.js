#!/usr/bin/env node
'use strict';

// Runs a check and records that it passed on this exact working tree, so an unchanged tree isn't checked twice.
// Usage: node receipt.js run [--again] -- <command> [args...]   run it, or reuse a pass for this tree
//        node receipt.js check -- <command> [args...]           exit 0 when a pass is on record, 1 when not
// Records go in the checkout's git folder (kete-loom/receipts). Never put secrets in the command: it is recorded.

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');

const fail = (message, code = 2) => {
  console.error(message);
  process.exit(code);
};

const split = process.argv.indexOf('--');
const [mode, ...options] = process.argv.slice(2, split < 0 ? undefined : split);
const command = split < 0 ? [] : process.argv.slice(split + 1);
const again = options.includes('--again');
if (!['run', 'check'].includes(mode) || !command.length || options.some((o) => o !== '--again') || (again && mode === 'check')) {
  fail('Usage: receipt.js run [--again] -- <command> [args...]\n       receipt.js check -- <command> [args...]');
}

const git = (args, env) =>
  execFileSync('git', args, { encoding: 'utf8', env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 28 }).trim();

let root;
let gitDir;
let objects;
let index;
let prefix;
try {
  root = git(['rev-parse', '--show-toplevel']);
  prefix = git(['rev-parse', '--show-prefix']);
  gitDir = git(['rev-parse', '--absolute-git-dir']);
  objects = path.resolve(git(['rev-parse', '--git-path', 'objects']));
  index = path.resolve(git(['rev-parse', '--git-path', 'index']));
} catch (e) {
  fail(`receipt: needs a git working tree (${String(e.stderr || e.message).trim()})`);
}

// The id of the tracked and untracked files as they are now, built in a scratch index and object
// store so the user's own are untouched. Handoff notes and planning files are left out: writing them is not a code change.
function treeId() {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'kl-receipt-'));
  try {
    const env = { GIT_INDEX_FILE: path.join(scratch, 'index'), GIT_OBJECT_DIRECTORY: scratch, GIT_ALTERNATE_OBJECT_DIRECTORIES: objects };
    if (fs.existsSync(index)) {
      const { mtimeMs } = fs.statSync(index);
      fs.copyFileSync(index, env.GIT_INDEX_FILE);
      // Git rehashes files as new as the index. Keep its age, or a quick same-size edit would look unchanged.
      const seconds = Math.floor(mtimeMs / 1000);
      fs.utimesSync(env.GIT_INDEX_FILE, seconds, seconds);
    }
    git(['-C', root, 'add', '-A'], env);
    git(['-C', root, 'rm', '-r', '-q', '-f', '--cached', '--ignore-unmatch', '--', '.handoff', '.planning'], env);
    return git(['-C', root, 'write-tree'], env);
  } catch (e) {
    return fail(`receipt: git could not read the working tree (${String(e.stderr || e.message).trim()})`);
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}

const label = command.join(' ');
const tree = treeId();
const key = crypto.createHash('sha256').update(JSON.stringify([tree, prefix, command])).digest('hex');
const file = path.join(gitDir, 'kete-loom', 'receipts', `${key}.json`);

let past = null;
try {
  past = JSON.parse(fs.readFileSync(file, 'utf8'));
} catch {
  // no record, or a damaged one: either way the check has to run
}
const passed = past !== null && past.exit === 0;

if (mode === 'check') {
  console.log(passed ? `receipt: PASS ${label} (tree ${tree.slice(0, 12)}, ${past.at})` : `receipt: none for ${label} on tree ${tree.slice(0, 12)}`);
  process.exit(passed ? 0 : 1);
}
if (passed && !again) {
  console.log(`receipt: PASS ${label} (reused: tree ${tree.slice(0, 12)} unchanged since ${past.at})`);
  process.exit(0);
}

// npm and friends are .cmd files on Windows, which only start through a shell; refuse what cmd.exe would parse.
const shell = process.platform === 'win32' && ['npm', 'npx', 'pnpm', 'yarn', 'bun'].includes(command[0]);
if (shell && command.some((a) => !/^[\w@+=:,./\\-]+$/.test(a))) fail('receipt: this command has characters cmd.exe would interpret; run it directly');

fs.rmSync(file, { force: true }); // a rerun that fails or changes files must not leave the old pass behind
const started = Date.now();
const r = spawnSync(command[0], command.slice(1), { stdio: 'inherit', shell });
if (r.error) fail(`receipt: could not start ${command[0]} (${r.error.message})`, 127);
const exit = r.status === null ? 1 : r.status; // null: killed by a signal

if (treeId() !== tree) {
  console.log(`receipt: ${exit ? 'FAIL' : 'PASS'} ${label}, not recorded: files changed while it ran`);
  process.exit(exit);
}
try {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(`${file}.${process.pid}`, JSON.stringify({ tree, command, folder: prefix, exit, at: new Date(started).toISOString(), seconds: Math.round((Date.now() - started) / 1000) }, null, 2));
  fs.renameSync(`${file}.${process.pid}`, file);
  console.log(`receipt: ${exit ? 'FAIL' : 'PASS'} ${label} (tree ${tree.slice(0, 12)})`);
} catch (e) {
  console.log(`receipt: ${exit ? 'FAIL' : 'PASS'} ${label}, not recorded: ${e.message}`);
}
process.exit(exit);
