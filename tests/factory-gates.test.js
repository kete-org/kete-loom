'use strict';

const { describe, test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { SCRIPTS, signedRepo, STORIES } = require('./lib/factory-repo');
const { runCommand, windowsProgram } = require(path.join(SCRIPTS, 'gates.js'));

// The project under test: sum.js must exist and work once a story has built it.
const TEST = "const assert = require('assert');\nassert.strictEqual(require('./sum')(1, 2), 3);\n";
const CONFIG = { checks: ['node lint.js'], setup: ['node setup.js'] };
const FILES = {
  'lint.js': "process.exit(require('fs').readdirSync('.').includes('bad.js') ? 1 : 0);\n",
  'setup.js': "require('fs').writeFileSync('installed', '');\n",
  '.gitignore': 'installed\n',
};
const LOCK = ['--', 'node', 'sum.test.js'];

const inTree = (dir, ...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' }).trim();
function commit(dir, files, message = 'work') {
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), text);
  }
  inTree(dir, 'add', '-A');
  inTree(dir, 'commit', '-qm', message);
}

// Takes a story to the given state and returns the folder it is built in.
async function build(r, id, { to = 'reviewing', test: name = 'sum.test.js', files = { 'sum.js': 'module.exports = (a, b) => a + b;\n' }, testText = TEST } = {}) {
  const me = ['--owner', 'a'];
  const { worktree } = await r.ok('claim', id, ...me);
  fs.mkdirSync(path.join(worktree, '.planning'), { recursive: true });
  fs.writeFileSync(path.join(worktree, '.planning', 'note.md'), 'evidence\n');
  await r.ok('gate', id, 'plan', '--result', 'pass', '--evidence', '.planning/note.md', ...me);
  await r.ok('advance', id, 'planned', ...me);
  if (to === 'planned') return worktree;
  commit(worktree, { [name]: testText });
  await r.ok('lock-tests', id, name, ...me, '--', 'node', name);
  await r.ok('advance', id, 'building', ...me);
  commit(worktree, files);
  if (to === 'building') return worktree;
  await r.ok('advance', id, 'verifying', ...me);
  if (to === 'verifying') return worktree;
  await r.ok('gate', id, 'checks', ...me);
  await r.ok('advance', id, 'reviewing', ...me);
  return worktree;
}
const start = () => signedRepo(CONFIG, FILES);

// Each test has its own repository and mostly waits for child processes, so they run side by side.
describe('factory gates', { concurrency: 4 }, () => {
  test('a story is built in its own worktree and lands on the integration branch, never on the base', async () => {
    const r = await start();
    const base = r.git('rev-parse', 'main');
    const worktree = await build(r, 'ST-001');
    assert.ok(fs.existsSync(path.join(worktree, 'installed')), 'the setup commands ran');
    assert.strictEqual(inTree(worktree, 'branch', '--show-current'), 'factory/clinic/ST-001');
    const out = await r.ok('integrate', 'ST-001', '--owner', 'a');
    assert.strictEqual(out.state, 'integrated');
    assert.match(r.git('show', 'factory/clinic/integration:sum.js'), /a \+ b/);
    assert.strictEqual(r.git('rev-parse', 'main'), base);
    assert.strictEqual(r.git('worktree', 'list').trim().split('\n').length, 1, 'finished worktrees are cleaned up');
    // The next story starts from the integrated work.
    assert.ok(fs.existsSync(path.join((await r.ok('claim', 'ST-002', '--owner', 'a')).worktree, 'sum.js')));
  });

  test('tests that already pass, do not run, or are not committed cannot be locked', async () => {
    const r = await start();
    const worktree = await build(r, 'ST-001', { to: 'planned' });
    const lock = async (...args) => (await r.f('lock-tests', 'ST-001', ...args)).out.refused;
    fs.writeFileSync(path.join(worktree, 'sum.test.js'), TEST);
    assert.match(await lock('sum.test.js', '--owner', 'a', ...LOCK), /uncommitted/);
    commit(worktree, { 'ok.test.js': '' });
    assert.match(await lock('ok.test.js', '--owner', 'a', '--', 'node', 'ok.test.js'), /already pass/);
    assert.match(await lock('sum.test.js', '--owner', 'a', '--', 'no-such-program'), /could not start/);
    assert.match(await lock('gone.test.js', '--owner', 'a', ...LOCK), /gone\.test\.js/);
  });

  test('code written before the tests are locked needs a reason', async () => {
    const r = await start();
    const worktree = await build(r, 'ST-001', { to: 'planned' });
    commit(worktree, { 'sum.test.js': TEST, 'sum.js': 'module.exports = () => 0;\n', '.planning/plan.md': 'x\n' });
    const lock = ['lock-tests', 'ST-001', 'sum.test.js', '--owner', 'a'];
    assert.match((await r.f(...lock, ...LOCK)).out.refused, /before the tests were locked: sum\.js\./);
    await r.ok(...lock, '--reason', 'the stub gives the test something to load', ...LOCK);
    assert.match((await r.ok('status')).stories['ST-001'].locks.reason, /stub/);
  });

  test('the checks gate fails when a locked test was edited, even if everything passes', async () => {
    const r = await start();
    const worktree = await build(r, 'ST-001', { to: 'building' });
    commit(worktree, { 'sum.test.js': '// too strict\n' });
    await r.ok('advance', 'ST-001', 'verifying', '--owner', 'a');
    const out = await r.f('gate', 'ST-001', 'checks', '--owner', 'a');
    assert.strictEqual(out.code, 1);
    assert.match(out.out.failures[0], /sum\.test\.js.*locked/);
    assert.match((await r.f('advance', 'ST-001', 'reviewing', '--owner', 'a')).out.refused, /checks gate/);
    // Going back with a reason is the way to change a wrong test. It has to fail or say why it does not.
    const relock = ['lock-tests', 'ST-001', 'sum.test.js', '--owner', 'a'];
    assert.match((await r.f(...relock, ...LOCK)).out.refused, /reason/);
    await r.ok(...relock, '--reason', 'the spec says strings are allowed', ...LOCK);
    assert.strictEqual((await r.ok('status')).stories['ST-001'].state, 'tests_locked');
  });

  test('the engine runs the checks itself and keeps the output', async () => {
    const r = await start();
    const worktree = await build(r, 'ST-001', { to: 'building', files: { 'sum.js': 'module.exports = () => 0;\n', 'bad.js': '' } });
    await r.ok('advance', 'ST-001', 'verifying', '--owner', 'a');
    assert.match((await r.f('gate', 'ST-001', 'checks', '--owner', 'a', '--result', 'pass')).err, /runs this gate itself/);
    const { code, out } = await r.f('gate', 'ST-001', 'checks', '--owner', 'a');
    assert.strictEqual(code, 1);
    assert.deepStrictEqual(out.failures, ['node lint.js exited 1', 'node sum.test.js exited 1']);
    assert.match(fs.readFileSync(out.evidence, 'utf8'), /AssertionError/);
    // Uncommitted work is not judged: the result would belong to no commit.
    fs.rmSync(path.join(worktree, 'bad.js'));
    assert.match((await r.f('gate', 'ST-001', 'checks', '--owner', 'a')).out.refused, /uncommitted/);
  });

  test('code committed after a review needs the gates again; planning notes do not', async () => {
    const r = await start();
    const worktree = await build(r, 'ST-001');
    commit(worktree, { '.planning/evidence.md': 'reviewed\n' });
    commit(worktree, { 'sum.js': 'module.exports = (a, b) => b + a;\n' });
    assert.match((await r.f('integrate', 'ST-001', '--owner', 'a')).out.refused, /checks gate has not passed on this code/);
    inTree(worktree, 'revert', '--no-edit', 'HEAD');
    await r.ok('integrate', 'ST-001', '--owner', 'a');
  });

  test('a story is not blamed for the tests of another one that was integrated while it was being built', async () => {
    const r = await signedRepo({ ...CONFIG, parallel: 2 }, { ...FILES, 'stories.json': STORIES.map((x) => ({ ...x, dependsOn: [] })) });
    const files = (name) => ['--files', name];
    const begin = async (id, owner, name) => {
      const { worktree } = await r.ok('claim', id, '--owner', owner);
      fs.mkdirSync(path.join(worktree, '.planning'), { recursive: true });
      fs.writeFileSync(path.join(worktree, '.planning', 'note.md'), 'evidence\n');
      await r.ok('gate', id, 'plan', '--result', 'pass', '--evidence', '.planning/note.md', '--owner', owner);
      await r.ok('advance', id, 'planned', '--owner', owner, ...files(`${name}.js`));
      commit(worktree, { [`${name}.test.js`]: `require('assert').strictEqual(require('./${name}.js'), 1);\n` });
      await r.ok('lock-tests', id, `${name}.test.js`, '--owner', owner, '--', 'node', `${name}.test.js`);
      await r.ok('advance', id, 'building', '--owner', owner);
      commit(worktree, { [`${name}.js`]: 'module.exports = 1;\n' });
      await r.ok('advance', id, 'verifying', '--owner', owner);
      return worktree;
    };
    await begin('ST-001', 'a', 'one');
    const second = await begin('ST-002', 'b', 'two');
    await r.ok('gate', 'ST-001', 'checks', '--owner', 'a');
    await r.ok('advance', 'ST-001', 'reviewing', '--owner', 'a');
    await r.ok('integrate', 'ST-001', '--owner', 'a');
    const { out } = await r.f('gate', 'ST-002', 'checks', '--owner', 'b');
    assert.deepStrictEqual(out.failures, []);
    await r.ok('advance', 'ST-002', 'reviewing', '--owner', 'b');
    await r.ok('integrate', 'ST-002', '--owner', 'b');
    assert.ok(!fs.existsSync(second));
    assert.match(r.git('ls-tree', '--name-only', 'factory/clinic/integration'), /one\.test\.js[\s\S]*two\.test\.js/);
  });

  test('code that a merge does not change is not checked a second time', async () => {
    const r = await start();
    const runs = path.join(r.dir, '..', `${path.basename(r.dir)}-runs`);
    // Leaves a line for every time the story's test runs.
    await build(r, 'ST-001', { testText: `require('fs').appendFileSync(${JSON.stringify(runs)}, 'x\\n');\n${TEST}` });
    const before = fs.readFileSync(runs, 'utf8').length;
    await r.ok('integrate', 'ST-001', '--owner', 'a');
    assert.strictEqual(fs.readFileSync(runs, 'utf8').length, before);
    const { integration, checks } = (await r.ok('status')).stories['ST-001'].gates;
    assert.strictEqual(integration.result, 'pass');
    assert.ok(fs.readFileSync(integration.evidence, 'utf8').includes(checks.evidence), 'the evidence leads to the run that counts');
  });

  test('a merge that breaks the suite leaves the integration branch untouched and reopens the story', async () => {
    const r = await start();
    await build(r, 'ST-001');
    // Someone else's work reaches the integration branch first and makes the merged result fail the lint.
    const other = path.join(r.dir, '..', `${path.basename(r.dir)}-other`);
    r.git('worktree', 'add', '-q', other, 'factory/clinic/integration');
    commit(other, { 'bad.js': '' });
    r.git('worktree', 'remove', '--force', other);
    const before = r.git('rev-parse', 'factory/clinic/integration');
    const { code, out } = await r.f('integrate', 'ST-001', '--owner', 'a');
    assert.strictEqual(code, 1);
    assert.deepStrictEqual(out.failures, ['node lint.js exited 1']);
    assert.strictEqual(r.git('rev-parse', 'factory/clinic/integration'), before);
    assert.strictEqual((await r.ok('status')).stories['ST-001'].state, 'building');
  });

  test('a merge conflict is reported with its files and changes nothing', async () => {
    const r = await start();
    await build(r, 'ST-001');
    const other = path.join(r.dir, '..', `${path.basename(r.dir)}-other`);
    r.git('worktree', 'add', '-q', other, 'factory/clinic/integration');
    commit(other, { 'sum.js': 'module.exports = null;\n' });
    r.git('worktree', 'remove', '--force', other);
    const { out } = await r.f('integrate', 'ST-001', '--owner', 'a');
    assert.deepStrictEqual(out.failures, ['merge conflict in sum.js']);
    assert.strictEqual(r.git('worktree', 'list').trim().split('\n').length, 2, 'the scratch merge is gone, the story worktree stays');
  });

  test("a later story cannot quietly change an earlier story's locked test", async () => {
    const r = await start();
    await build(r, 'ST-001');
    await r.ok('integrate', 'ST-001', '--owner', 'a');
    const worktree = await build(r, 'ST-002', { to: 'building', test: 'two.test.js', testText: "require('./two');\n", files: { 'two.js': '', 'sum.test.js': '' } });
    await r.ok('advance', 'ST-002', 'verifying', '--owner', 'a');
    assert.match((await r.f('gate', 'ST-002', 'checks', '--owner', 'a')).out.failures[0], /sum\.test\.js.*ST-001/);
    // Locking it as its own, with a reason, is allowed and on the record.
    assert.ok(worktree);
    await r.ok('lock-tests', 'ST-002', 'two.test.js', 'sum.test.js', '--owner', 'a', '--reason', 'sums are now rounded', '--', 'node', 'two.test.js');
    await r.ok('advance', 'ST-002', 'building', '--owner', 'a');
    await r.ok('advance', 'ST-002', 'verifying', '--owner', 'a');
    await r.ok('gate', 'ST-002', 'checks', '--owner', 'a');
  });

  test('integrating again after a kill between the merge and the record finishes the job', async () => {
    const r = await start();
    const worktree = await build(r, 'ST-001');
    // The merge went through but nothing was recorded.
    r.git('update-ref', 'refs/heads/factory/clinic/integration', inTree(worktree, 'rev-parse', 'HEAD'));
    assert.strictEqual((await r.ok('integrate', 'ST-001', '--owner', 'a')).state, 'integrated');
  });

  test('a second attempt starts clean on its own branch', async () => {
    const r = await start();
    const first = await build(r, 'ST-001', { to: 'building' });
    await r.ok('advance', 'ST-001', 'failed', '--owner', 'a', '--reason', 'wrong approach');
    const second = await r.ok('claim', 'ST-001', '--owner', 'a');
    assert.strictEqual(second.branch, 'factory/clinic/ST-001-a2');
    assert.notStrictEqual(second.worktree, first);
    assert.ok(!fs.existsSync(path.join(second.worktree, 'sum.js')));
  });

  test('the report leads with what is built, what is not and what a person must do', async () => {
    const r = await start();
    r.write('two.json', [{ ...STORIES[1], id: 'ST-003', dependsOn: [] }]);
    await r.ok('import', 'two.json');
    await r.ok('sign', '--how', 'chat');
    await build(r, 'ST-003', { to: 'planned' });
    await r.ok('park', 'ST-003', '--owner', 'a', '--reason', 'later');
    await build(r, 'ST-001');
    await r.ok('integrate', 'ST-001', '--owner', 'a');
    await r.ok('decide', 'Sums are integers only');
    const { report, complete } = await r.ok('report');
    assert.strictEqual(complete, false);
    const text = fs.readFileSync(path.join(r.dir, report), 'utf8');
    const at = ['NOT FINISHED', '## Built', 'ST-001', '## Not built', 'ST-003', '## Needs a person', '- ST-003: later', '## Cost', '## Decided without you', 'integers only'].map((x) => text.indexOf(x));
    assert.ok(at.every((n, i) => n >= 0 && (i === 0 || n > at[i - 1])), text);
  });

  // One story, integrated, and a way to hand in a verdict on it.
  async function integrated(files) {
    const r = await signedRepo(CONFIG, { ...FILES, 'stories.json': [STORIES[0]] });
    await build(r, 'ST-001', files);
    await r.ok('integrate', 'ST-001', '--owner', 'a');
    const verdict = (rows, commit = r.git('rev-parse', 'factory/clinic/integration').trim()) => r.write('.planning/verdict.md', `Commit: ${commit}\n\n${rows.map((x) => `| ${x} |`).join('\n')}\n`);
    const judge = (target, gate, result, ...more) => r.f('gate', target, gate, '--result', result, '--evidence', '.planning/verdict.md', ...more);
    return { ...r, verdict, judge };
  }

  test('a verdict on an epic needs a row with evidence for every criterion, on this code', async () => {
    const r = await integrated();
    const { candidate, commit } = await r.ok('candidate');
    assert.ok(fs.existsSync(path.join(candidate, 'sum.js')));
    assert.strictEqual(inTree(candidate, 'rev-parse', 'HEAD'), commit);
    assert.strictEqual(inTree(candidate, 'remote'), '', 'nothing can be pushed from it');
    const refused = async (rows, ...at) => {
      r.verdict(rows, ...at);
      return (await r.judge('EPIC-01', 'product', 'pass')).out.refused;
    };
    assert.match(await refused(['ST-001 AC1 | PASS | sum 1 2 printed 3'], 'abc'), /does not name the commit/);
    assert.match(await refused(['ST-001 AC1 | PASS |  ']), /no row .*ST-001 AC1/);
    assert.match(await refused(['ST-001 AC1 | FAIL | printed 4, a small glitch']), /says FAIL for ST-001 AC1/);
    const failed = await r.judge('EPIC-01', 'product', 'fail');
    assert.deepStrictEqual([failed.code, failed.out.rounds, failed.out.failures], [1, 1, ['ST-001 AC1 failed']]);
    assert.deepStrictEqual(await r.ok('next', '--owner', 'a'), { action: 'fix', target: 'EPIC-01', gates: ['product'] });
    r.write('fix.json', [{ ...STORIES[1], id: 'ST-010', dependsOn: [] }]);
    assert.deepStrictEqual((await r.ok('fix', 'EPIC-01', 'fix.json')).added, ['ST-010']);
    assert.strictEqual((await r.ok('next', '--owner', 'a')).story, 'ST-010');
  });

  test('a run ends with a release candidate only after every release gate, and the report says so', async () => {
    const r = await integrated();
    r.verdict(['ST-001 AC1 | PASS | sum 1 2 printed 3']);
    for (const g of ['product', 'review']) assert.strictEqual((await r.judge('EPIC-01', g, 'pass')).code, 0);
    await r.ok('gate', 'release', 'clean-clone');
    for (const g of ['product', 'security']) assert.strictEqual((await r.judge('release', g, 'pass')).code, 0);
    assert.strictEqual((await r.ok('report')).complete, false);
    assert.strictEqual((await r.judge('release', 'docs', 'pass')).code, 0);
    assert.deepStrictEqual(await r.ok('next', '--owner', 'a'), { action: 'stop', reason: 'done' });
    const { complete, report } = await r.ok('report');
    assert.strictEqual(complete, true);
    assert.match(fs.readFileSync(path.join(r.dir, report), 'utf8'), /RELEASE CANDIDATE READY.*not merged to `main`/);
  });

  test('the clean clone finds unfinished work and what only worked on the builder\'s machine', async () => {
    const r = await integrated({ files: { 'sum.js': 'module.exports = (a, b) => a + b; // TODO: subtract\n', 'notes.md': '# TODO app\n' } });
    r.verdict(['ST-001 AC1 | PASS | sum 1 2 printed 3']);
    for (const g of ['product', 'review']) await r.judge('EPIC-01', g, 'pass');
    const { code, out } = await r.f('gate', 'release', 'clean-clone');
    assert.strictEqual(code, 1);
    assert.strictEqual(out.failures.length, 1);
    assert.match(out.failures[0], /unfinished work in sum\.js/);
  });

  test('a wrong locked test is unlocked with a reason and locked again', async () => {
    const r = await start();
    await build(r, 'ST-001', { to: 'building' });
    assert.match((await r.f('unlock-tests', 'ST-001', '--owner', 'a')).out.refused, /say why/);
    await r.ok('unlock-tests', 'ST-001', '--owner', 'a', '--reason', 'the spec allows spaces');
    assert.strictEqual((await r.ok('status')).stories['ST-001'].locks.open, 'the spec allows spaces');
    await r.ok('advance', 'ST-001', 'verifying', '--owner', 'a');
    assert.strictEqual((await r.ok('status')).stories['ST-001'].locks.open, undefined);
  });

  test('another clone can go on from the copy that report leaves', async () => {
    const r = await start();
    await r.ok('report');
    const git = path.join(r.dir, '.git', 'kete-loom');
    const before = (await r.ok('status')).stories;
    fs.renameSync(git, `${git}-gone`);
    await r.ok('rebuild', '--run', 'clinic');
    assert.deepStrictEqual((await r.ok('status')).stories, before);
  });

  const head = (r) => r.git('rev-parse', 'factory/clinic/integration');

  test('only the reviewed commit is merged, whatever the branch name points at', async () => {
    const r = await start();
    const worktree = await build(r, 'ST-001');
    const reviewed = inTree(worktree, 'rev-parse', 'HEAD');
    commit(worktree, { 'evil.js': '' });
    inTree(worktree, 'checkout', '-q', '--detach', reviewed);
    await r.ok('integrate', 'ST-001', '--owner', 'a');
    assert.doesNotMatch(r.git('ls-tree', '--name-only', 'factory/clinic/integration'), /evil/);
  });

  for (const [what, act] of [
    ['the brief changed', (r) => r.write('docs/brief.md', 'other\n')],
    ['the run is paused', (r) => r.ok('pause')],
    ['the run is stopped', (r) => r.ok('stop')],
  ]) {
    test(`claimed work is not integrated when ${what}`, async () => {
      const r = await start();
      await build(r, 'ST-001');
      const before = head(r);
      await act(r);
      assert.strictEqual((await r.f('integrate', 'ST-001', '--owner', 'a')).code, 1);
      assert.strictEqual(head(r), before);
    });
  }

  test('a check that runs out of time fails, even if it then exits 0 or ignores being stopped', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kl-timeout-'));
    for (const onTerm of ['process.exit(0)', '0']) {
      fs.writeFileSync(path.join(dir, 'hang.js'), `process.on('SIGTERM', () => { ${onTerm} }); setTimeout(() => {}, 8000);`);
      const started = Date.now();
      const { exit, timedOut } = runCommand('node hang.js', dir, path.join(dir, 'log'), 0.02);
      assert.deepStrictEqual([exit, timedOut], [124, true]);
      assert.ok(Date.now() - started < 7000);
    }
  });

  test('on Windows a program is looked up first, so a typo is not taken for a failing test', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kl-path-'));
    for (const f of ['node.exe', 'npm', 'npm.cmd', 'gradlew.bat']) fs.writeFileSync(path.join(dir, f), '');
    const env = { PATH: ['/nowhere', dir].join(path.delimiter) };
    assert.deepStrictEqual(windowsProgram('node', '/', env), { shell: false });
    assert.deepStrictEqual(windowsProgram('npm', '/', env), { shell: true });
    assert.deepStrictEqual(windowsProgram('npm.cmd', '/', env), { shell: true });
    assert.deepStrictEqual(windowsProgram('./gradlew', dir, { PATH: '' }), { shell: true });
    assert.strictEqual(windowsProgram('no-such-program', '/', env), null);
  });

  test('a check that rewrites tracked files does not pass on code nobody committed', async () => {
    // The lint repairs sum.js, but only where other.js exists: in the merged result.
    const r = await signedRepo(CONFIG, { ...FILES, 'lint.js': "const fs = require('fs'); if (fs.existsSync('other.js')) fs.writeFileSync('gen.txt', 'new');\n", 'gen.txt': 'old' });
    await build(r, 'ST-001');
    const other = path.join(r.dir, '..', `${path.basename(r.dir)}-other`);
    r.git('worktree', 'add', '-q', other, 'factory/clinic/integration');
    commit(other, { 'other.js': '' });
    r.git('worktree', 'remove', '--force', other);
    const before = head(r);
    const { code, out } = await r.f('integrate', 'ST-001', '--owner', 'a');
    assert.strictEqual(code, 1);
    assert.match(out.failures[0], /gen\.txt/);
    assert.strictEqual(head(r), before);
  });

  test('a run whose integrated work is missing from this clone does not start over from the base', async () => {
    const r = await start();
    await build(r, 'ST-001');
    await r.ok('integrate', 'ST-001', '--owner', 'a');
    r.git('branch', '-m', 'factory/clinic/integration', 'elsewhere');
    const { code, out } = await r.f('claim', 'ST-002', '--owner', 'a');
    assert.strictEqual(code, 1);
    assert.match(out.refused, /ST-001.*factory\/clinic\/integration/);
    assert.strictEqual((await r.ok('status')).stories['ST-002'].state, 'ready');
  });

  test('a worktree folder that was deleted is opened and set up again', async () => {
    const r = await start();
    const { worktree } = await r.ok('claim', 'ST-001', '--owner', 'a');
    fs.rmSync(worktree, { recursive: true });
    await r.ok('worktree', 'ST-001');
    assert.ok(fs.existsSync(path.join(worktree, 'installed')));
  });
});
