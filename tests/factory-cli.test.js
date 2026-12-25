'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync, execFileSync } = require('child_process');

const SCRIPTS = path.join(__dirname, '..', 'skills', 'software-factory', 'scripts');
const FACTORY = path.join(SCRIPTS, 'factory.js');
const { loadConfig, DEFAULTS } = require(path.join(SCRIPTS, 'contract.js'));

const STORIES = [
  { id: 'ST-001', title: 'Walking skeleton', epic: 'EPIC-01', priority: 'must', size: 'S', state: 'ready', spec: 'a1' },
  { id: 'ST-002', title: 'Sign up', epic: 'EPIC-01', priority: 'must', size: 'M', state: 'ready', spec: 'a2', dependsOn: ['ST-001'] },
];

// A repository with a brief, one commit and a package.json that has a test script.
function repo(config) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kl-factory-cli-')));
  const git = (...a) => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...a], { cwd: dir, encoding: 'utf8' });
  const write = (rel, text) => {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), typeof text === 'string' ? text : JSON.stringify(text));
  };
  write('docs/brief.md', '# Clinic booking\n');
  write('package.json', { scripts: { test: 'node --test' } });
  if (config) write('.planning/factory.json', config);
  write('stories.json', STORIES);
  git('init', '-q', '-b', 'main');
  git('add', '.');
  git('commit', '-qm', 'init');
  const f = (...args) => {
    const r = spawnSync(process.execPath, [FACTORY, ...args, '--json'], { cwd: dir, encoding: 'utf8', input: '' });
    let out = null;
    try {
      out = JSON.parse(r.stdout);
    } catch { /* the assertions below show stderr */ }
    return { code: r.status, out, err: r.stderr };
  };
  const ok = (...args) => {
    const r = f(...args);
    assert.strictEqual(r.code, 0, `${args.join(' ')}: ${r.err}${JSON.stringify(r.out)}`);
    return r.out;
  };
  return { dir, git, write, f, ok };
}

function signedRepo(config) {
  const r = repo(config);
  r.ok('init', 'docs/brief.md', '--run', 'clinic');
  r.ok('import', 'stories.json');
  r.ok('sign', '--how', 'chat');
  return r;
}

test('a run goes from init to a claim, and its state stays out of the working tree', () => {
  const r = repo();
  assert.strictEqual(r.ok('init', 'docs/brief.md', '--run', 'clinic').run, 'clinic');
  assert.deepStrictEqual(r.ok('import', 'stories.json').stories, 2);
  assert.strictEqual(r.ok('next', '--owner', 'a').reason, 'unsigned');
  assert.strictEqual(r.ok('sign', '--how', 'chat').how, 'chat');
  assert.deepStrictEqual(r.ok('next', '--owner', 'a'), { action: 'claim', story: 'ST-001' });
  const claimed = r.ok('claim', 'ST-001', '--owner', 'a');
  assert.deepStrictEqual([claimed.state, claimed.attempt], ['claimed', 1]);
  assert.strictEqual(r.ok('next', '--owner', 'a').action, 'continue');
  // Only the exported copy of the contract is in the tree; the record is in the git folder.
  assert.strictEqual(r.git('status', '--porcelain', '-uall').trim(), '?? .planning/factory/clinic/contract.md');
  assert.ok(fs.existsSync(path.join(r.dir, '.git', 'kete-loom', 'factory', 'clinic', 'events.jsonl')));
});

test('every worktree sees the same run', () => {
  const r = signedRepo();
  const other = path.join(r.dir, '..', `${path.basename(r.dir)}-wt`);
  r.git('worktree', 'add', '-q', other, '-b', 'x');
  const out = spawnSync(process.execPath, [FACTORY, 'status', '--json'], { cwd: other, encoding: 'utf8' });
  assert.strictEqual(JSON.parse(out.stdout).run, 'clinic', out.stderr);
});

test('signing needs a person: with no terminal it is refused unless recorded as given in chat', () => {
  const r = repo();
  r.ok('init', 'docs/brief.md', '--run', 'clinic');
  r.ok('import', 'stories.json');
  const refused = r.f('sign');
  assert.strictEqual(refused.code, 1);
  assert.match(refused.out.refused, /terminal/);
});

for (const [what, change] of [
  ['brief', (r) => r.write('docs/brief.md', '# Something else\n')],
  ['config', (r) => r.write('.planning/factory.json', { budget: { sessions: 500 } })],
]) {
  test(`changing the ${what} after signing voids the contract until it is signed again`, () => {
    const r = signedRepo();
    change(r);
    const claim = r.f('claim', 'ST-001', '--owner', 'a');
    assert.strictEqual(claim.code, 1);
    assert.match(claim.out.refused, /changed since it was signed/);
    assert.strictEqual(r.ok('next', '--owner', 'a').reason, 'unsigned');
    r.ok('sign', '--how', 'chat');
    r.ok('claim', 'ST-001', '--owner', 'a');
  });
}

test('changing a must story after signing needs a new signature; adding a story does not', () => {
  const r = signedRepo();
  r.write('more.json', [{ ...STORIES[0], id: 'ST-003' }]);
  r.ok('import', 'more.json');
  assert.strictEqual(r.ok('next', '--owner', 'a').action, 'claim');
  r.write('weaker.json', [{ ...STORIES[1], priority: 'could' }]);
  r.ok('import', 'weaker.json');
  assert.strictEqual(r.ok('next', '--owner', 'a').reason, 'unsigned');
});

test('importing the same backlog twice changes nothing', () => {
  const r = signedRepo();
  const before = r.ok('status');
  r.ok('import', 'stories.json');
  assert.deepStrictEqual(r.ok('status').stories, before.stories);
  assert.strictEqual(r.ok('next', '--owner', 'a').action, 'claim');
});

test('a bad backlog is refused with the reason', () => {
  const r = repo();
  r.ok('init', 'docs/brief.md', '--run', 'clinic');
  const bad = (stories) => {
    r.write('bad.json', stories);
    const out = r.f('import', 'bad.json');
    assert.strictEqual(out.code, 1, out.err);
    return out.out.refused;
  };
  const [one, two] = STORIES;
  assert.match(bad([{ ...one, dependsOn: ['ST-002'] }, two]), /circle: ST-001 -> ST-002 -> ST-001/);
  assert.match(bad([two]), /ST-001, which is not in the backlog/);
  assert.match(bad([{ ...one, id: '../x' }]), /not a valid story id/);
  assert.match(bad([{ ...one, size: 'L' }]), /size/);
});

test('an agent cannot jump a gate, release, or answer a parked story', () => {
  const r = signedRepo();
  r.ok('claim', 'ST-001', '--owner', 'a');
  assert.match(r.f('advance', 'ST-001', 'planned', '--owner', 'a').out.refused, /plan gate/);
  assert.match(r.f('advance', 'ST-001', 'integrated', '--owner', 'a').out.refused, /cannot become/);
  r.ok('park', 'ST-001', '--owner', 'a', '--reason', 'needs the SMS account');
  assert.match(r.f('answer', 'ST-001').out.refused, /terminal/);
  assert.strictEqual(r.ok('next', '--owner', 'a').reason, 'parked_only');
  r.ok('answer', 'ST-001', '--how', 'chat', '--reason', 'use the sandbox');
  assert.strictEqual(r.ok('next', '--owner', 'a').action, 'claim');
});

test('a failed story comes back for another attempt by itself', () => {
  const r = signedRepo();
  for (const state of ['ready', 'parked']) {
    r.ok('claim', 'ST-001', '--owner', 'a');
    r.ok('advance', 'ST-001', 'failed', '--owner', 'a', '--reason', 'migration does not run');
    assert.strictEqual(r.ok('status').stories['ST-001'].state, state);
  }
});

test('pause stops new claims, and only a person resumes', () => {
  const r = signedRepo();
  r.ok('pause');
  assert.strictEqual(r.ok('next', '--owner', 'a').reason, 'paused');
  assert.strictEqual(r.f('claim', 'ST-001', '--owner', 'a').code, 1);
  assert.strictEqual(r.f('resume').code, 1);
  r.ok('resume', '--how', 'chat');
  r.ok('claim', 'ST-001', '--owner', 'a');
});

test('the contract names the scope, budget, checks and what never happens', () => {
  const r = signedRepo({ budget: { sessions: 12, hours: 3 } });
  const text = fs.readFileSync(path.join(r.dir, '.planning/factory/clinic/contract.md'), 'utf8');
  for (const want of [/docs\/brief\.md @ [0-9a-f]{12}/, /ST-002 Sign up/, /12 sessions/, /3 hours/, /npm test/, /merge to `main`/i, /approved in chat/i]) assert.match(text, want);
});

test('decisions made without the user are kept and listed', () => {
  const r = signedRepo();
  r.ok('decide', 'Dates use the browser locale; change src/date.ts to undo');
  assert.match(r.ok('status').decisions[0].text, /browser locale/);
});

test('the run survives losing state.json', () => {
  const r = signedRepo();
  r.ok('claim', 'ST-001', '--owner', 'a');
  const file = path.join(r.dir, '.git', 'kete-loom', 'factory', 'clinic', 'state.json');
  const good = fs.readFileSync(file, 'utf8');
  fs.rmSync(file);
  r.ok('rebuild');
  assert.strictEqual(fs.readFileSync(file, 'utf8'), good);
});

test('preflight reports what would stop an unattended run', () => {
  const r = repo();
  r.ok('init', 'docs/brief.md', '--run', 'clinic');
  assert.strictEqual(r.ok('preflight').ok, true);
  fs.rmSync(path.join(r.dir, 'docs/brief.md'));
  const bad = r.f('preflight');
  assert.strictEqual(bad.code, 1);
  assert.ok(bad.out.checks.some((c) => !c.ok && /brief/.test(c.name)));
});

test('usage errors exit 2, and an unknown run is named', () => {
  const r = repo();
  assert.strictEqual(r.f('nonsense').code, 2);
  assert.strictEqual(r.f('init').code, 2);
  assert.strictEqual(r.f('init', 'docs/brief.md', '--run', '../x').code, 2);
  assert.match(r.f('status').err, /no factory run/);
  r.ok('init', 'docs/brief.md', '--run', 'one');
  assert.strictEqual(r.f('init', 'docs/brief.md', '--run', 'one').code, 1);
  r.ok('init', 'docs/brief.md', '--run', 'two');
  assert.match(r.f('status').err, /--run/);
  assert.strictEqual(r.ok('status', '--run', 'one').run, 'one');
});

test('the config fills in defaults and refuses unknown keys and wrong types', () => {
  assert.deepStrictEqual(loadConfig('{}'), DEFAULTS);
  assert.strictEqual(loadConfig('{"budget":{"hours":2}}').budget.sessions, 60);
  for (const [text, want] of [
    ['{"budgt":{}}', /budgt/], ['{"caps":{"reviewRounds":"3"}}', /caps\.reviewRounds/], ['{"parallel":4}', /parallel/], ['{"parallel":0}', /parallel/],
    ['{"tracker":{"kind":"trello"}}', /tracker\.kind/], ['{"git":{"integration":"main"}}', /git\.integration/], ['{"checks":[]}', /checks/],
    ['{"budget":{"hours":-1}}', /budget\.hours/], ['{', /JSON/],
  ]) assert.throws(() => loadConfig(text), want, text);
});
