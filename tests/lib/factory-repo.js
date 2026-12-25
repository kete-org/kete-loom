'use strict';

const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, execFileSync } = require('child_process');

const SCRIPTS = path.join(__dirname, '..', '..', 'skills', 'software-factory', 'scripts');
const FACTORY = path.join(SCRIPTS, 'factory.js');

const STORIES = [
  { id: 'ST-001', title: 'Walking skeleton', epic: 'EPIC-01', priority: 'must', size: 'S', state: 'ready', spec: 'a1' },
  { id: 'ST-002', title: 'Sign up', epic: 'EPIC-01', priority: 'must', size: 'M', state: 'ready', spec: 'a2', dependsOn: ['ST-001'] },
];

// A repository with a brief, one commit and a package.json that has a test script.
function repo(config, files = {}) {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'kl-factory-cli-')));
  const git = (...a) => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...a], { cwd: dir, encoding: 'utf8' });
  const write = (rel, text) => {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), typeof text === 'string' ? text : JSON.stringify(text));
  };
  write('docs/brief.md', '# Clinic booking\n');
  write('package.json', { scripts: { test: 'node --test' } });
  if (config) write('.planning/factory.json', config);
  write('stories.json', STORIES);
  for (const [rel, text] of Object.entries(files)) write(rel, text);
  git('init', '-q', '-b', 'main');
  git('config', 'user.email', 't@t');
  git('config', 'user.name', 't');
  git('add', '.');
  git('commit', '-qm', 'init');
  const f = (...args) =>
    new Promise((resolve, reject) => {
      // --json goes first: everything after -- is a command to run.
      const p = spawn(process.execPath, [FACTORY, '--json', ...args], { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'] });
      let [stdout, err] = ['', ''];
      p.stdout.on('data', (d) => (stdout += d));
      p.stderr.on('data', (d) => (err += d));
      p.on('error', reject);
      p.on('close', (code) => resolve({ code, out: stdout ? JSON.parse(stdout) : null, err }));
    });
  const ok = async (...args) => {
    const r = await f(...args);
    assert.strictEqual(r.code, 0, `${args.join(' ')}: ${r.err}${JSON.stringify(r.out)}`);
    return r.out;
  };
  return { dir, git, write, f, ok };
}

async function signedRepo(config, files) {
  const r = repo(config, files);
  await r.ok('init', 'docs/brief.md', '--run', 'clinic');
  await r.ok('import', 'stories.json');
  await r.ok('sign', '--how', 'chat');
  return r;
}

module.exports = { SCRIPTS, FACTORY, STORIES, repo, signedRepo };
