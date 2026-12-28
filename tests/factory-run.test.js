'use strict';

const { describe, test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { SCRIPTS, repo } = require('./lib/factory-repo');
const { fakeHost, json } = require('./lib/fake-host');
const { run, NotReady, productionSecrets, without, parseAnswer } = require('../scripts/lib/factory-run');
const claude = require('../scripts/lib/factory-hosts/claude');
const kete = require('../scripts/lib/factory-hosts/kete');
const codex = require('../scripts/lib/factory-hosts/codex');
const { runProcess } = require('../scripts/lib/factory-hosts/process');
const { openStore } = require(path.join(SCRIPTS, 'store.js'));
const { openMarkdown } = require(path.join(SCRIPTS, '..', '..', 'work-item-tracking', 'scripts', 'markdown.js'));

// Holdouts must not land in the real home folder.
process.env.KETE_LOOM_STATE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'kl-run-state-'));
const CHECKS = { checks: ['node check.js'] };
const ENV = { PATH: process.env.PATH, HOME: process.env.HOME, SystemRoot: process.env.SystemRoot, TEMP: process.env.TEMP, KETE_LOOM_STATE_DIR: process.env.KETE_LOOM_STATE_DIR, GIT_AUTHOR_NAME: 't' };

// A repository with a backlog of the given titles, and a contract signed at a terminal.
async function ready(titles, config = {}, how = 'terminal') {
  const r = repo({ ...CHECKS, ...config }, { 'check.js': '', 'README.md': '# App\n' });
  const tracker = openMarkdown(r.dir);
  tracker.create([
    { type: 'epic', externalKey: 'e', title: 'Epic', description: 'x', priority: 'must' },
    ...titles.map((title, i) => ({ type: 'story', externalKey: `s${i}`, parentKey: 'e', title, description: 'x', acceptanceCriteria: ['Given 1, when I run it, then I see 1.'], priority: 'must', size: 'S', requirementIds: [`R-${i + 1}`], dependsOn: [] })),
  ]);
  await r.ok('init', 'docs/brief.md', '--run', 'app');
  await r.ok('import');
  // The tests have no terminal, so the signature is recorded the way "sign" records one.
  await r.ok('sign', '--how', 'chat');
  const store = openStore(path.join(r.dir, '.git', 'kete-loom', 'factory', 'app'));
  const { contract, config: c, checks } = store.load().state;
  if (how === 'terminal') store.transact(() => [{ type: 'signed', by: 'person', how, contract: contract.hash, config: c, checks }]);
  const lines = [];
  const go = (host, more = {}) => run({ cwd: r.dir, host, env: ENV, log: (l) => lines.push(l), sleep: async () => {}, scanner: () => ({ text: 'nothing found', missing: [] }), ...more });
  const states = async () => Object.fromEntries(Object.values((await r.ok('status')).stories).map((s) => [s.id, s.state]));
  return { ...r, tracker, store, go, lines, states };
}

describe('unattended factory run', { concurrency: 4 }, () => {
  test('four good stories, a vague one and one that never works: four integrated, two parked, exit 2', async () => {
    const r = await ready(['One', 'Two', 'Vague reports', 'Hard one', 'Three', 'Four']);
    const host = fakeHost();
    assert.strictEqual(await r.go(host), 2, r.lines.join('\n'));
    assert.deepStrictEqual(await r.states(), { 'ST-001': 'integrated', 'ST-002': 'integrated', 'ST-003': 'parked', 'ST-004': 'parked', 'ST-005': 'integrated', 'ST-006': 'integrated' });
    const { stories, usd, sessions } = await r.ok('status');
    assert.match(stories['ST-003'].reason, /Which report/);
    assert.match(stories['ST-004'].reason, /checks: node test\/ST-004\.js exited 1/);
    assert.strictEqual(sessions, host.calls.length);
    assert.ok(Math.abs(usd - host.calls.length * 0.1) < 1e-6);
    assert.match(r.lines.join('\n'), /NOT FINISHED/);
    assert.strictEqual(r.git('branch', '--show-current').trim(), 'main');
    assert.strictEqual(r.git('log', '--oneline', 'main').trim().split('\n').length, 1, 'main is untouched');
  });

  test('killed halfway and started again, no finished story is built twice', async () => {
    const r = await ready(['One', 'Two', 'Three']);
    const program = path.join(__dirname, 'lib', 'fake-host.js');
    const first = spawnSync(process.execPath, [program, r.dir, '2'], { env: ENV, encoding: 'utf8' });
    assert.notStrictEqual(first.status, 0);
    assert.strictEqual(Object.values(await r.states()).filter((s) => s === 'integrated').length, 2, first.stderr);
    const host = fakeHost();
    assert.strictEqual(await r.go(host), 0, r.lines.join('\n'));
    assert.deepStrictEqual([...new Set(host.calls.map((c) => c.story).filter(Boolean))], ['ST-003']);
    assert.strictEqual(r.git('log', '--merges', '--format=%s', 'factory/app/integration').trim().split('\n').length, 3);
  });

  test('a failed epic is repaired with a new story, judged again, and ends in a release candidate', async () => {
    const r = await ready(['One']);
    const host = fakeHost({ overrides: { evaluate: ({ nth, usual, ...o }) => (nth === 1 ? usual(o).replace('AC1 | PASS | ran it -> 1', 'AC1 | FAIL | ran it -> 2') : usual(o)) } });
    assert.strictEqual(await r.go(host), 0, r.lines.join('\n'));
    assert.deepStrictEqual(await r.states(), { 'ST-001': 'integrated', 'ST-002': 'integrated' });
    assert.match(fs.readFileSync(path.join(r.dir, '.planning/factory/app/report.md'), 'utf8'), /RELEASE CANDIDATE READY[\s\S]*Added ST-002 Repair the sum/);
  });

  test("the tests' author never gets the plan, and the builder never hears of holdouts", async () => {
    const r = await ready(['One']);
    let inTree = null;
    const host = fakeHost({ overrides: { tests: ({ usual, ...o }) => { inTree = fs.existsSync(path.join(o.cwd, '.planning/evidence/ST-001/plan.md')); return usual(o); } } });
    await r.go(host);
    const said = (name) => host.calls.find((c) => c.name === name).prompt;
    assert.strictEqual(inTree, false);
    assert.doesNotMatch(said('tests'), /SECRET-PLAN/);
    assert.match(said('build'), /SECRET-PLAN/);
    assert.doesNotMatch(said('build'), /do it twice/);
    assert.match(said('evaluate'), /do it twice/);
  });

  test('one review reads all stories of an epic, and what it finds is repaired by a new story', async () => {
    const r = await ready(['One', 'Two']);
    const host = fakeHost({
      overrides: {
        review: ({ nth, usual, ...o }) => {
          // What a reviewer changes stays in a clone nobody uses.
          fs.writeFileSync(path.join(o.cwd, 'src', 'ST-001.js'), 'module.exports = 1; // helped\n');
          return nth === 1 ? json({ spec: { result: 'pass', findings: 'ok' }, quality: { result: 'fail', findings: 'src/ST-001.js:1 is a stub' } }) : usual(o);
        },
      },
    });
    assert.strictEqual(await r.go(host), 0, r.lines.join('\n'));
    const [first, second, ...more] = host.calls.filter((c) => c.name === 'review').map((c) => c.prompt);
    assert.strictEqual(more.length, 0);
    for (const id of ['ST-001', 'ST-002']) assert.match(first, new RegExp(`### ${id} [\\s\\S]*git diff [0-9a-f]{40}\\^1 [0-9a-f]{40}[\\s\\S]*test/${id}\\.js`));
    assert.match(second, /### ST-003 Repair the sum/);
    assert.match(host.calls.find((c) => c.name === 'fix').prompt, /src\/ST-001\.js:1 is a stub/);
    assert.doesNotMatch(r.git('show', 'factory/app/integration:src/ST-001.js'), /helped/);
  });

  test('a builder who doubts a locked test gets it judged by its author, who may keep it', async () => {
    const r = await ready(['One']);
    const host = fakeHost({
      overrides: {
        build: ({ nth, usual, ...o }) => (nth === 1 ? json({ status: 'test_wrong', question: 'AC1 says 1, the test wants 1' }) : usual(o)),
        tests: ({ nth, usual, ...o }) => (nth === 2 ? json({ status: 'refused', reason: 'the story says 1' }) : usual(o)),
      },
    });
    assert.strictEqual(await r.go(host), 0, r.lines.join('\n'));
    assert.match(host.calls.filter((c) => c.name === 'build')[1].prompt, /The test is right: the story says 1/);
  });

  test('a conflict with integrated work is resolved in the story branch and checked again', async () => {
    const both = ({ usual, ...o }) => {
      const out = usual(o);
      fs.writeFileSync(path.join(o.cwd, 'shared.txt'), `${o.story}\n`);
      return out;
    };
    const r = await ready(['One', 'Two'], { parallel: 2 });
    let markers;
    const host = fakeHost({
      overrides: {
        build: both,
        integrate({ cwd }) {
          markers = fs.readFileSync(path.join(cwd, 'shared.txt'), 'utf8');
          fs.writeFileSync(path.join(cwd, 'shared.txt'), 'ST-001\nST-002\n');
          return json({ status: 'ok' });
        },
      },
    });
    assert.strictEqual(await r.go(host), 0, r.lines.join('\n'));
    assert.match(markers, /<<<<<<< /);
    assert.strictEqual(r.git('show', 'factory/app/integration:shared.txt'), 'ST-001\nST-002\n');
  });

  // Resolves when all of them are there at once; a session that is left alone fails the test.
  const meeting = (n) => {
    let here = 0;
    let all;
    const together = new Promise((resolve) => (all = resolve));
    return async () => {
      if (++here === n) all('together');
      assert.strictEqual(await Promise.race([together, new Promise((res) => setTimeout(res, 30000, 'alone').unref())]), 'together');
    };
  };

  test('the tests are written while the plan is made, in another folder', async () => {
    const r = await ready(['One']);
    const meet = meeting(2);
    const host = fakeHost({
      overrides: {
        plan: async ({ usual, ...o }) => (await meet(), usual(o)),
        tests: async ({ usual, ...o }) => (await meet(), usual(o)),
      },
    });
    assert.strictEqual(await r.go(host), 0, r.lines.join('\n'));
    const at = (name) => host.calls.find((c) => c.name === name).cwd;
    assert.notStrictEqual(at('plan'), at('tests'));
    assert.strictEqual(at('build'), at('tests'));
    assert.ok(!fs.existsSync(at('plan')), 'the folder of the plan is cleared away');
    assert.strictEqual(host.calls.filter((c) => c.name === 'tests').length, 1);
  });

  test('a refused plan is made again without paying for the tests again', async () => {
    const r = await ready(['One']);
    const host = fakeHost({ overrides: { 'plan-check': ({ nth, usual, ...o }) => (nth === 1 ? json({ result: 'fail', findings: 'AC1 has no task' }) : usual(o)) } });
    assert.strictEqual(await r.go(host), 0, r.lines.join('\n'));
    const named = (name) => host.calls.filter((c) => c.name === name);
    assert.deepStrictEqual([named('plan').length, named('tests').length], [2, 1]);
    assert.match(named('plan')[1].prompt, /AC1 has no task/);
  });

  test('tests that could not be written beside the plan are written after it', async () => {
    const r = await ready(['One']);
    const host = fakeHost({ overrides: { tests: ({ nth, usual, ...o }) => (nth === 1 ? { ok: false, error: 'it crashed' } : usual(o)) } });
    assert.strictEqual(await r.go(host), 0, r.lines.join('\n'));
    assert.deepStrictEqual(host.calls.slice(0, 5).map((c) => c.name).sort(), ['build', 'plan', 'plan-check', 'tests', 'tests']);
  });

  test('a story that waits for a file keeps its tests for its next turn', async () => {
    const r = await ready(['One', 'Two'], { parallel: 2 });
    const host = fakeHost({ overrides: { plan: ({ usual, ...o }) => (usual(o), json({ status: 'ok', files: ['src/routes.js'] })) } });
    assert.strictEqual(await r.go(host), 0, r.lines.join('\n'));
    assert.match(r.lines.join('\n'), /waits for ST-00/);
    assert.deepStrictEqual(host.calls.filter((c) => c.name === 'tests').map((c) => c.story).sort(), ['ST-001', 'ST-002']);
  });

  test('kept tests that no longer fit the integrated work are written again', async () => {
    const r = await ready(['One', 'Two'], { parallel: 2 });
    const host = fakeHost({
      overrides: {
        plan: ({ usual, ...o }) => (usual(o), json({ status: 'ok', files: ['shared.txt'] })),
        tests: ({ usual, ...o }) => {
          fs.writeFileSync(path.join(o.cwd, 'shared.txt'), `${o.story}\n`);
          return usual(o).replace('"status":"ok"', '"status":"ok","setup":"they need shared.txt"');
        },
      },
    });
    assert.strictEqual(await r.go(host), 0, r.lines.join('\n'));
    assert.match(r.lines.join('\n'), /no longer fit and are written again/);
    assert.strictEqual(host.calls.filter((c) => c.name === 'tests').length, 3);
  });

  test('sessions that run together never get more money than is left', async () => {
    const r = await ready(['One', 'Two'], { parallel: 2, budget: { spendUsd: 5 }, unattended: { sessionUsd: 2 } });
    let promised = 0;
    let most = 0;
    let spentUsd = 0;
    const host = fakeHost({ usd: 0.5 });
    const { run: usual } = host;
    host.run = async (o) => {
      promised += o.usd;
      most = Math.max(most, spentUsd + promised);
      await new Promise((res) => setTimeout(res, 100));
      const out = await usual(o);
      promised -= o.usd;
      spentUsd += out.usd;
      return out;
    };
    await r.go(host);
    assert.ok(most <= 5 + 1e-9, `${most} was promised`);
  });

  test('the release is judged by three sessions at the same time, each in its own clone', async () => {
    const r = await ready(['One', 'Two']);
    const e = r.tracker.create([{ type: 'epic', externalKey: 'e2', title: 'Second', description: 'x', priority: 'must' }, { type: 'story', externalKey: 'z', parentKey: 'e2', title: 'Three', description: 'x', acceptanceCriteria: ['Given 1, when I run it, then I see 1.'], priority: 'must', size: 'S', requirementIds: ['R-9'], dependsOn: [] }]);
    await r.ok('import');
    r.store.transact((s) => [{ type: 'signed', by: 'person', how: 'terminal', contract: s.contract.hash, config: s.config, checks: s.checks }]);
    const meet = meeting(3);
    const late = async ({ usual, ...o }) => (await meet(), usual(o));
    const host = fakeHost({ overrides: { security: late, docs: late, evaluate: ({ nth, usual, ...o }) => (nth === 3 ? late({ usual, ...o }) : usual(o)) } });
    assert.strictEqual(await r.go(host), 0, `${JSON.stringify(e)}\n${r.lines.join('\n')}`);
    assert.strictEqual(new Set(host.calls.slice(-3).map((c) => c.cwd)).size, 3);
  });

  test('no story gets a security review; the release session is told that it is the only one', async () => {
    const r = await ready(['One']);
    const host = fakeHost();
    assert.strictEqual(await r.go(host), 0, r.lines.join('\n'));
    const said = (name) => host.calls.filter((c) => c.name === name).map((c) => c.prompt);
    assert.doesNotMatch(said('review')[0], /security-review/);
    assert.strictEqual(said('security').length, 1);
    assert.match(said('security')[0], /only security review/);
  });

  test('everything the release checks find is repaired in one round', async () => {
    const r = await ready(['One']);
    const bad = (what) => ({ nth, usual, ...o }) => (nth === 1 ? json({ result: 'fail', findings: what }) : usual(o));
    const host = fakeHost({ overrides: { security: bad('a secret in the log'), docs: bad('no start command') } });
    assert.strictEqual(await r.go(host), 0, r.lines.join('\n'));
    const fixes = host.calls.filter((c) => c.name === 'fix');
    assert.strictEqual(fixes.length, 1);
    assert.match(fixes[0].prompt, /a secret in the log[\s\S]*no start command/);
  });

  test('two independent stories are built at the same time', async () => {
    const r = await ready(['One', 'Two'], { parallel: 2 });
    let both;
    const together = new Promise((resolve) => (both = resolve));
    let building = 0;
    const host = fakeHost({
      overrides: {
        // Each waits until the other is being built too, so this can only end if they overlap.
        async build({ usual, ...o }) {
          if (++building === 2) both('together');
          assert.strictEqual(await Promise.race([together, new Promise((res) => setTimeout(res, 30000, 'alone').unref())]), 'together');
          return usual(o);
        },
      },
    });
    assert.strictEqual(await r.go(host), 0, r.lines.join('\n'));
  });

  test('two stories that change the same file, or both add a migration, are built one after the other', async () => {
    const r = await ready(['One', 'Two', 'Three'], { parallel: 3 });
    const declared = { 'ST-001': ['src/routes.js'], 'ST-002': ['src/', 'db/migrations/002.sql'], 'ST-003': ['db/migrations/001.sql'] };
    const busy = new Set();
    const clashes = [];
    const host = fakeHost({
      overrides: {
        plan: ({ usual, ...o }) => (usual(o), json({ status: 'ok', files: declared[o.story] })),
        async build({ usual, ...o }) {
          for (const other of busy) clashes.push(`${other}+${o.story}`);
          busy.add(o.story);
          await new Promise((res) => setTimeout(res, 300));
          return usual(o);
        },
      },
    });
    const log = (l) => {
      r.lines.push(l);
      busy.delete((/^(\S+) integrated$/.exec(l) || [])[1]);
    };
    assert.strictEqual(await r.go(host, { log }), 0, r.lines.join('\n'));
    assert.deepStrictEqual(clashes.filter((c) => c.includes('ST-002')), []);
    assert.match(r.lines.join('\n'), /waits for ST-00/);
    const { stories } = await r.ok('status');
    assert.ok(Object.values(stories).every((s) => s.state === 'integrated'));
  });

  test('rate limits are waited out, a spent budget exits 3, and a scan that could not run parks the release', async () => {
    const r = await ready(['One', 'Two'], { budget: { spendUsd: 0.65 } });
    const waits = [];
    const host = fakeHost({ overrides: { plan: ({ nth, usual, ...o }) => (nth <= 2 ? { ok: false, limited: true, error: '429', usd: 0 } : usual(o)) } });
    assert.strictEqual(await r.go(host, { sleep: async (ms) => waits.push(ms) }), 3, r.lines.join('\n'));
    assert.deepStrictEqual(waits.slice(0, 2), [60000, 120000]);
    assert.ok(host.calls.at(-1).usd < 5, 'the last sessions get what is left');
    const s = await ready(['One']);
    assert.strictEqual(await s.go(fakeHost(), { scanner: () => ({ text: '', missing: ['dependencies'] }) }), 2);
    assert.match((await s.ok('status')).judged.release.parked, /not checked: dependencies/);
  });

  test('Ctrl-C stops the session and keeps the claim for the next start', async () => {
    const r = await ready(['One']);
    const stop = new AbortController();
    const host = fakeHost({ overrides: { build: () => { stop.abort(); return { ok: false, error: 'killed' }; } } });
    assert.strictEqual(await r.go(host, { signal: stop.signal }), 130);
    assert.deepStrictEqual(await r.states(), { 'ST-001': 'building' });
    assert.strictEqual(await r.go(fakeHost()), 0, r.lines.join('\n'));
  });

  test('it refuses a chat approval, live credentials and agent settings nobody read; a dry run starts nothing', async () => {
    const r = await ready(['One'], {}, 'chat');
    r.write('.claude/settings.json', '{}');
    const host = fakeHost();
    const env = { ...ENV, DB_URL: 'postgres://app:pw@db.example.com/app', STRIPE: 'sk_live_x' };
    await assert.rejects(r.go(host, { env }), (e) => e instanceof NotReady && /approved in a chat/.test(e.message) && /DB_URL, STRIPE/.test(e.message) && !/pw@/.test(e.message) && /\.claude\/settings\.json/.test(e.message));
    assert.strictEqual(await r.go(host, { env, dryRun: true }), 4);
    assert.strictEqual(host.calls.length, 0);
    assert.deepStrictEqual(await r.states(), { 'ST-001': 'ready' });
  });
});

describe('unattended run, when things go wrong', { concurrency: 4 }, () => {
  test('git hooks a story changed are never started, and no secret reaches an agent or a check', async () => {
    const r = await ready(['One']);
    r.git('config', 'core.hooksPath', '.hooks');
    const marker = path.join(r.dir, '..', `${path.basename(r.dir)}-hook-ran`);
    const seen = [];
    const host = fakeHost({
      overrides: {
        build: ({ usual, ...o }) => {
          seen.push(...Object.keys(o.env));
          for (const h of ['pre-commit', 'post-commit', 'commit-msg', 'post-checkout', 'pre-merge-commit', 'post-merge']) {
            fs.mkdirSync(path.join(o.cwd, '.hooks'), { recursive: true });
            fs.writeFileSync(path.join(o.cwd, '.hooks', h), `#!/bin/sh\ntouch '${marker}'\nexit 1\n`, { mode: 0o755 });
          }
          return usual(o);
        },
      },
    });
    const env = { ...ENV, GITHUB_TOKEN: 'x', JIRA_API_TOKEN: 'x', FAKE_KEY: 'x' };
    assert.strictEqual(await r.go(host, { env }), 0, r.lines.join('\n'));
    assert.ok(!fs.existsSync(marker));
    assert.deepStrictEqual(seen.filter((n) => /TOKEN|KEY|STATE_DIR/.test(n)), ['FAKE_KEY']);
  });

  test('a reason for other files does not excuse tests that already pass', async () => {
    const r = await ready(['One']);
    const host = fakeHost({
      overrides: {
        tests: ({ cwd, story }) => {
          fs.mkdirSync(path.join(cwd, 'test'), { recursive: true });
          fs.writeFileSync(path.join(cwd, 'test', `${story}.js`), '// nothing\n');
          return json({ status: 'ok', files: [`test/${story}.js`], command: `node test/${story}.js`, setup: 'none' });
        },
      },
    });
    assert.strictEqual(await r.go(host), 2);
    assert.deepStrictEqual(await r.states(), { 'ST-001': 'parked' });
    assert.ok(!host.calls.some((c) => c.name === 'build'));
  });

  test('a story that can never be claimed ends the run instead of turning in circles', async () => {
    const r = await ready(['One', 'Two']);
    const host = fakeHost();
    fs.rmSync(path.join(r.dir, '.planning', 'backlog', 'EPIC-01-epic', 'ST-001-one'), { recursive: true });
    await assert.rejects(r.go(host), /ST-001.*missing from the tracker/);
    assert.ok(r.lines.length < 10);
  });

  test('what limited and cut-off sessions cost is counted', async () => {
    const r = await ready(['One'], { budget: { spendUsd: 3 }, unattended: { sessionUsd: 1 } });
    const limited = fakeHost({ overrides: { plan: () => ({ ok: false, limited: true, error: '429', usd: 1 }) } });
    assert.strictEqual(await r.go(limited), 3, r.lines.join('\n'));
    assert.strictEqual(limited.calls.filter((c) => c.name === 'plan').length, 3);
    const s = await ready(['One'], { unattended: { sessionUsd: 2 } });
    const cutOff = () => ({ ok: false, error: 'it ran out of time', usd: null });
    await s.go(fakeHost({ overrides: { plan: cutOff, tests: cutOff } }));
    const { usd, sessions } = await s.ok('status');
    assert.strictEqual(usd, sessions * 2);
  });

  test('no session starts with less money than one usually costs, and the story keeps its place', async () => {
    const r = await ready(['One'], { budget: { spendUsd: 2.5 } });
    const host = fakeHost({ usd: 1 });
    assert.strictEqual(await r.go(host), 3, r.lines.join('\n'));
    assert.strictEqual(host.calls.length, 2);
    assert.deepStrictEqual(await r.states(), { 'ST-001': 'planned' });
  });

  test('every session is told what it may run', async () => {
    const r = await ready(['One'], { unattended: { allow: ['node tool.js'] } });
    const host = fakeHost();
    assert.strictEqual(await r.go(host), 0, r.lines.join('\n'));
    assert.ok(host.calls.some((c) => c.name === 'evaluate'));
    for (const c of host.calls) assert.match(c.prompt, /You may run: .*`node tool\.js`/, c.name);
  });

  test('a plan with a glob costs the story an attempt, not the run', async () => {
    const r = await ready(['One', 'Two']);
    const host = fakeHost({ overrides: { plan: ({ usual, ...o }) => (usual(o), json({ status: 'ok', files: o.story === 'ST-001' ? ['src/*.js'] : ['src/ST-002.js'] })) } });
    assert.strictEqual(await r.go(host), 2, r.lines.join('\n'));
    assert.deepStrictEqual(await r.states(), { 'ST-001': 'parked', 'ST-002': 'integrated' });
  });

  test('an ignored .planning folder is found before the start', async () => {
    const r = await ready(['One']);
    r.write('.gitignore', '.planning/evidence/\n');
    const host = fakeHost();
    await assert.rejects(r.go(host), (e) => e instanceof NotReady && /ignored by git/.test(e.message));
    assert.strictEqual(host.calls.length, 0);
  });

  test('a second attempt starts with a builder, also when the first one ended on the merge', async () => {
    const r = await ready(['One'], { caps: { reviewRounds: 1 } });
    // Passes in the story's folder and fails in the scratch merge, until the second attempt.
    r.write('check.js', "const { existsSync } = require('fs'); if (existsSync('bad') && /merge-/.test(process.cwd())) process.exit(1);\n");
    r.git('add', 'check.js');
    r.git('commit', '-qm', 'check');
    const other = `${r.dir}-other`;
    const host = fakeHost({ overrides: { build: ({ usual, nth, ...o }) => {
      if (!/-a2/.test(o.cwd)) fs.writeFileSync(path.join(o.cwd, 'bad'), '');
      // Something else is integrated meanwhile, or the merged code would not be checked again.
      if (!fs.existsSync(other)) {
        r.git('worktree', 'add', '-q', other, 'factory/app/integration');
        fs.writeFileSync(path.join(other, 'other.txt'), '');
        r.git('-C', other, 'add', 'other.txt');
        r.git('-C', other, 'commit', '-qm', 'other');
        r.git('-C', other, 'checkout', '-q', '--detach');
      }
      return usual(o);
    } } });
    assert.strictEqual(await r.go(host), 0, `${r.lines.join('\n')}\n${host.calls.map((c) => `${c.name} ${c.cwd}`).join('\n')}`);
    const second = host.calls.filter((c) => /-a2/.test(c.cwd) && ['build', 'integrate'].includes(c.name)).map((c) => c.name);
    assert.deepStrictEqual(second, ['build']);
  });

  test('a contract signed again during the run stops it, so nobody runs on old terms', async () => {
    const r = await ready(['One']);
    const host = fakeHost({ overrides: { async build({ usual, ...o }) {
      await r.ok('sign', '--how', 'chat');
      return usual(o);
    } } });
    await assert.rejects(r.go(host), /signed again/);
  });
});

test('secrets are named, never shown, and only the host\'s own sign-in reaches an agent', () => {
  const names = ['PGPASSWORD', 'DB_PASS', 'MYSQL_PWD', 'SECRET_KEY_BASE', 'NPM_AUTHTOKEN', 'npm_config__authToken', 'DOCKER_AUTH_CONFIG', 'SSH_AUTH_SOCK', 'OPENAI_API_KEY', 'STRIPE_KEY'];
  const plain = ['PWD', 'OLDPWD', 'GIT_AUTHOR_NAME', 'HOME', 'COMPASS', 'KEYBOARD', 'MONKEY'];
  assert.deepStrictEqual(Object.keys(without(Object.fromEntries([...names, ...plain].map((n) => [n, 'x'])), (n) => claude.ownEnv.test(n))), plain);
  const env = { AWS_SECRET_ACCESS_KEY: 'x', PROD_API_KEY: 'x', DEV_URL: 'postgres://a:b@localhost/x', NPM_TOKEN: 'x', ANTHROPIC_API_KEY: 'x', PATH: 'x', HTTPS_PROXY: 'http://u:p@proxy.example.com' };
  assert.deepStrictEqual(productionSecrets(env), ['AWS_SECRET_ACCESS_KEY', 'PROD_API_KEY']);
  assert.deepStrictEqual(productionSecrets(env, ['AWS_SECRET_ACCESS_KEY', 'PROD_API_KEY']), []);
  assert.deepStrictEqual(Object.keys(without(env, (n) => n.startsWith('ANTHROPIC_'))), ['DEV_URL', 'ANTHROPIC_API_KEY', 'PATH', 'HTTPS_PROXY']);
  assert.deepStrictEqual(parseAnswer('```json\n{"a":1}\n```\nthen\n```json\n{"a":2}\n```'), { a: 2 });
  assert.throws(() => parseAnswer('Looks good to me'), /agreed form/);
});

test('Claude Code: locked-down flags, and an error is seen although it says "success"', () => {
  const o = { write: true, model: 'm', usd: 2, allow: ['npm test'], domains: ['registry.npmjs.org'], gitDir: '/r/.git', hide: ['/h'] };
  const args = claude.args(o);
  const after = (f) => args[args.indexOf(f) + 1];
  assert.strictEqual(after('--permission-mode'), 'dontAsk');
  assert.match(after('--allowedTools'), /Edit,Write,Bash\(npm test\),Bash\(npm test \*\)/);
  assert.doesNotMatch(claude.args({ ...o, write: false }).join(' '), /Agent,Edit/);
  assert.ok(!args.some((a) => /dangerously|bypass/i.test(a)));
  const { sandbox } = JSON.parse(after('--settings'));
  assert.deepStrictEqual([sandbox.enabled, sandbox.failIfUnavailable, sandbox.allowUnsandboxedCommands, sandbox.filesystem.denyWrite, sandbox.filesystem.denyRead], [true, true, false, ['/r/.git'], ['/h']]);
  // Without this, a Node kept in the home folder cannot be found in the sandbox.
  assert.ok(sandbox.filesystem.allowRead.includes(path.dirname(process.execPath)));
  const read = (r, code = 0) => claude.read({ code, stdout: JSON.stringify(r), stderr: '', timedOut: false });
  assert.deepStrictEqual([read({ subtype: 'success', is_error: false, result: 'hi', total_cost_usd: 0.2 }).ok, read({ subtype: 'success', is_error: false, result: 'hi', total_cost_usd: 0.2 }).usd], [true, 0.2]);
  assert.deepStrictEqual([read({ subtype: 'success', is_error: true, result: 'API Error: 429 rate limit' }).ok, read({ subtype: 'success', is_error: true, result: 'API Error: 429 rate limit' }).limited], [false, true]);
  assert.strictEqual(read({ subtype: 'error_max_turns', is_error: false }).ok, false);
  assert.match(claude.read({ code: 1, stdout: '', stderr: 'no sandbox', timedOut: false }).error, /no sandbox/);
});

test('Kete Code: a budget and time limit in every job, and its work comes back uncommitted', () => {
  const spec = kete.spec({ write: false, usd: 5, minutes: 30, allow: ['npm test'] });
  assert.deepStrictEqual(spec.policy, { version: 1, allow: [{ action: 'shell', resource: 'npm test*' }], budget: 5, timeout: 30 });
  assert.match(kete.read({ code: 4, stdout: '{"outcome":"budget"}', stderr: '' }).error, /spending cap/);
  const r = repo(null);
  const job = `${r.dir}-job`;
  r.git('worktree', 'add', '-q', '-b', 'kete/job/1', job);
  fs.writeFileSync(path.join(job, 'new.txt'), 'x');
  const head = r.git('rev-parse', 'HEAD');
  kete.collect({ ok: true, job: { isolated: true, worktree: job, branch: 'kete/job/1' } }, { cwd: r.dir, write: true });
  assert.strictEqual(fs.readFileSync(path.join(r.dir, 'new.txt'), 'utf8'), 'x');
  assert.strictEqual(r.git('rev-parse', 'HEAD'), head);
  assert.ok(!fs.existsSync(job));
  assert.strictEqual(r.git('branch', '--list', 'kete/*').trim(), '');
  // A second job cannot land on uncommitted work. Its folder and branch go away all the same.
  r.git('worktree', 'add', '-q', '-b', 'kete/job/3', job);
  fs.writeFileSync(path.join(job, 'new.txt'), 'other');
  assert.throws(() => kete.collect({ ok: true, job: { isolated: true, worktree: job, branch: 'kete/job/3' } }, { cwd: r.dir, write: true }));
  assert.ok(!fs.existsSync(job));
  // A job that changed nothing must not touch the story's history, also when git still remembers an older position.
  r.git('commit', '-qm', 'new');
  const later = r.git('rev-parse', 'HEAD');
  r.git('worktree', 'add', '-q', '-b', 'kete/job/2', job);
  kete.collect({ ok: true, job: { isolated: true, worktree: job, branch: 'kete/job/2' } }, { cwd: r.dir, write: true });
  assert.strictEqual(r.git('rev-parse', 'HEAD'), later);
});

test('Codex: read-only unless it writes, and a failed turn is an error', () => {
  assert.deepStrictEqual(codex.args({ write: false, cwd: '/w' }).slice(0, 5), ['exec', '--sandbox', 'read-only', '-c', 'approval_policy="never"']);
  const read = (...events) => codex.read({ code: 0, stdout: events.map((e) => JSON.stringify(e)).join('\n'), stderr: '', timedOut: false });
  assert.deepStrictEqual([read({ type: 'item.completed', item: { type: 'agent_message', text: 'hi' } }, { type: 'turn.completed' }).ok, read({ type: 'item.completed', item: { type: 'agent_message', text: 'hi' } }, { type: 'turn.completed' }).text], [true, 'hi']);
  assert.match(read({ type: 'turn.failed', error: { message: 'boom' } }).error, /boom/);
});

test('a session that runs too long is ended together with what it started', async () => {
  const started = Date.now();
  const child = "require('child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 20000)'], { stdio: 'inherit' }); setTimeout(() => {}, 20000)";
  const out = await runProcess(process.execPath, ['-e', child], { minutes: 0.01, env: process.env });
  assert.strictEqual(out.timedOut, true);
  assert.ok(Date.now() - started < 10000);
});
