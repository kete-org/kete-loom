'use strict';

const { describe, test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const { SCRIPTS, FACTORY, STORIES, repo, signedRepo } = require('./lib/factory-repo');
const { loadConfig, DEFAULTS } = require(path.join(SCRIPTS, 'contract.js'));

// Each test has its own repository and mostly waits for child processes, so they run side by side.
describe('factory commands', { concurrency: 4 }, () => {
  test('a run goes from init to a claim, and its state stays out of the working tree', async () => {
    const r = repo();
    assert.strictEqual((await r.ok('init', 'docs/brief.md', '--run', 'clinic')).run, 'clinic');
    assert.deepStrictEqual((await r.ok('import', 'stories.json')).stories, 2);
    assert.strictEqual((await r.ok('next', '--owner', 'a')).reason, 'unsigned');
    assert.strictEqual((await r.ok('sign', '--how', 'chat')).how, 'chat');
    assert.deepStrictEqual(await r.ok('next', '--owner', 'a'), { action: 'claim', story: 'ST-001' });
    const claimed = await r.ok('claim', 'ST-001', '--owner', 'a');
    assert.deepStrictEqual([claimed.state, claimed.attempt], ['claimed', 1]);
    assert.strictEqual((await r.ok('next', '--owner', 'a')).action, 'continue');
    // Only the exported copy of the contract is in the tree; the record is in the git folder.
    assert.strictEqual(r.git('status', '--porcelain', '-uall').trim(), '?? .planning/factory/clinic/contract.md');
    assert.ok(fs.existsSync(path.join(r.dir, '.git', 'kete-loom', 'factory', 'clinic', 'events.jsonl')));
  });

  test('every worktree sees the same run', async () => {
    const r = await signedRepo();
    const other = path.join(r.dir, '..', `${path.basename(r.dir)}-wt`);
    r.git('worktree', 'add', '-q', other, '-b', 'x');
    const out = spawnSync(process.execPath, [FACTORY, 'status', '--json'], { cwd: other, encoding: 'utf8' });
    assert.strictEqual(JSON.parse(out.stdout).run, 'clinic', out.stderr);
  });

  test('signing needs a person: with no terminal it is refused unless recorded as given in chat', async () => {
    const r = repo();
    await r.ok('init', 'docs/brief.md', '--run', 'clinic');
    await r.ok('import', 'stories.json');
    const refused = await r.f('sign');
    assert.strictEqual(refused.code, 1);
    assert.match(refused.out.refused, /terminal/);
  });

  for (const [what, change] of [
    ['brief', (r) => r.write('docs/brief.md', '# Something else\n')],
    ['config', (r) => r.write('.planning/factory.json', { budget: { sessions: 500 } })],
  ]) {
    test(`changing the ${what} after signing voids the contract until it is signed again`, async () => {
      const r = await signedRepo();
      change(r);
      const claim = await r.f('claim', 'ST-001', '--owner', 'a');
      assert.strictEqual(claim.code, 1);
      assert.match(claim.out.refused, /changed since it was signed/);
      assert.strictEqual((await r.ok('next', '--owner', 'a')).reason, 'unsigned');
      await r.ok('sign', '--how', 'chat');
      await r.ok('claim', 'ST-001', '--owner', 'a');
    });
  }

  test('changing a must story after signing needs a new signature; so does adding one; adding a should story does not', async () => {
    const r = await signedRepo();
    r.write('more.json', [{ ...STORIES[0], id: 'ST-003', priority: 'should' }]);
    await r.ok('import', 'more.json');
    assert.strictEqual((await r.ok('next', '--owner', 'a')).action, 'claim');
    r.write('weaker.json', [{ ...STORIES[1], priority: 'could' }]);
    await r.ok('import', 'weaker.json');
    assert.strictEqual((await r.ok('next', '--owner', 'a')).reason, 'unsigned');
    for (const story of [{ ...STORIES[0], id: 'ST-004' }, { ...STORIES[0], id: 'ST-003', priority: 'must' }]) {
      await r.ok('sign', '--how', 'chat');
      r.write('must.json', [story]);
      await r.ok('import', 'must.json');
      assert.strictEqual((await r.ok('next', '--owner', 'a')).reason, 'unsigned', story.id);
    }
  });

  test('importing the same backlog twice changes nothing', async () => {
    const r = await signedRepo();
    const before = await r.ok('status');
    await r.ok('import', 'stories.json');
    assert.deepStrictEqual((await r.ok('status')).stories, before.stories);
    assert.strictEqual((await r.ok('next', '--owner', 'a')).action, 'claim');
  });

  test('a bad backlog is refused with the reason', async () => {
    const r = repo();
    await r.ok('init', 'docs/brief.md', '--run', 'clinic');
    const bad = async (stories) => {
      r.write('bad.json', stories);
      const out = await r.f('import', 'bad.json');
      assert.strictEqual(out.code, 1, out.err);
      return out.out.refused;
    };
    const [one, two] = STORIES;
    assert.match(await bad([{ ...one, dependsOn: ['ST-002'] }, two]), /circle: ST-001 -> ST-002 -> ST-001/);
    assert.match(await bad([two]), /ST-001, which is not in the backlog/);
    assert.match(await bad([{ ...one, id: '../x' }]), /not a valid story id/);
    assert.match(await bad([{ ...one, size: 'L' }]), /size/);
  });

  test('an agent cannot jump a gate, release, or answer a parked story', async () => {
    const r = await signedRepo();
    await r.ok('claim', 'ST-001', '--owner', 'a');
    assert.match((await r.f('advance', 'ST-001', 'planned', '--owner', 'a')).out.refused, /plan gate/);
    assert.match((await r.f('advance', 'ST-001', 'integrated', '--owner', 'a')).out.refused, /cannot become/);
    await r.ok('park', 'ST-001', '--owner', 'a', '--reason', 'needs the SMS account');
    assert.match((await r.f('answer', 'ST-001')).out.refused, /terminal/);
    assert.strictEqual((await r.ok('next', '--owner', 'a')).reason, 'parked_only');
    await r.ok('answer', 'ST-001', '--how', 'chat', '--reason', 'use the sandbox');
    assert.strictEqual((await r.ok('next', '--owner', 'a')).action, 'claim');
  });

  test('a failed story comes back for another attempt by itself', async () => {
    const r = await signedRepo();
    for (const state of ['ready', 'parked']) {
      await r.ok('claim', 'ST-001', '--owner', 'a');
      await r.ok('advance', 'ST-001', 'failed', '--owner', 'a', '--reason', 'migration does not run');
      assert.strictEqual((await r.ok('status')).stories['ST-001'].state, state);
    }
  });

  test('pause stops new claims, and only a person resumes', async () => {
    const r = await signedRepo();
    await r.ok('pause');
    assert.strictEqual((await r.ok('next', '--owner', 'a')).reason, 'paused');
    assert.strictEqual((await r.f('claim', 'ST-001', '--owner', 'a')).code, 1);
    assert.strictEqual((await r.f('resume')).code, 1);
    await r.ok('resume', '--how', 'chat');
    await r.ok('claim', 'ST-001', '--owner', 'a');
  });

  test('the contract names the scope, budget, checks and what never happens', async () => {
    const r = await signedRepo({ budget: { sessions: 12, hours: 3 } });
    const text = fs.readFileSync(path.join(r.dir, '.planning/factory/clinic/contract.md'), 'utf8');
    for (const want of [/docs\/brief\.md @ [0-9a-f]{12}/, /ST-002 Sign up/, /12 sessions/, /3 hours/, /npm test/, /Security:\*\* checked once, at the end/, /merge to `main`/i, /approved in chat/i]) assert.match(text, want);
  });

  test('decisions made without the user are kept and listed', async () => {
    const r = await signedRepo();
    await r.ok('decide', 'Dates use the browser locale; change src/date.ts to undo');
    assert.match((await r.ok('status')).decisions[0].text, /browser locale/);
  });

  test('the run survives losing state.json', async () => {
    const r = await signedRepo();
    await r.ok('claim', 'ST-001', '--owner', 'a');
    const file = path.join(r.dir, '.git', 'kete-loom', 'factory', 'clinic', 'state.json');
    const good = fs.readFileSync(file, 'utf8');
    fs.rmSync(file);
    await r.ok('rebuild');
    assert.strictEqual(fs.readFileSync(file, 'utf8'), good);
  });

  test('preflight reports what would stop an unattended run', async () => {
    const r = repo();
    await r.ok('init', 'docs/brief.md', '--run', 'clinic');
    assert.strictEqual((await r.ok('preflight')).ok, true);
    fs.rmSync(path.join(r.dir, 'docs/brief.md'));
    const bad = await r.f('preflight');
    assert.strictEqual(bad.code, 1);
    assert.ok(bad.out.checks.some((c) => !c.ok && /brief/.test(c.name)));
  });

  test('usage errors exit 2, and an unknown run is named', async () => {
    const r = repo();
    assert.strictEqual((await r.f('nonsense')).code, 2);
    assert.strictEqual((await r.f('init')).code, 2);
    assert.strictEqual((await r.f('init', 'docs/brief.md', '--run', '../x')).code, 2);
    assert.match((await r.f('status')).err, /no factory run/);
    await r.ok('init', 'docs/brief.md', '--run', 'one');
    assert.strictEqual((await r.f('init', 'docs/brief.md', '--run', 'one')).code, 1);
    await r.ok('init', 'docs/brief.md', '--run', 'two');
    assert.match((await r.f('status')).err, /--run/);
    assert.strictEqual((await r.ok('status', '--run', 'one')).run, 'one');
  });

  test('the config fills in defaults and refuses unknown keys and wrong types', async () => {
    assert.deepStrictEqual(loadConfig('{}'), DEFAULTS);
    assert.strictEqual(loadConfig('{"budget":{"hours":2}}').budget.sessions, 120);
    for (const [text, want] of [
      ['{"budgt":{}}', /budgt/], ['{"caps":{"reviewRounds":"3"}}', /caps\.reviewRounds/], ['{"parallel":4}', /parallel/], ['{"parallel":0}', /parallel/],
      ['{"tracker":{"kind":"trello"}}', /tracker\.kind/], ['{"git":{"integration":"main"}}', /git\.integration/], ['{"git":{"integration":"factory/{run}"}}', /git\.integration/], ['{"checks":[]}', /checks/],
      ['{"budget":{"hours":-1}}', /budget\.hours/], ['{', /JSON/],
    ]) assert.throws(() => loadConfig(text), want, text);
  });

  test('the brief is found through another name for the same folder', async () => {
    const r = repo();
    // A link here; on Windows also the short form of a long folder name.
    const link = `${r.dir}-link`;
    fs.symlinkSync(r.dir, link, 'junction');
    await r.ok('init', path.join(link, 'docs', 'brief.md'), '--run', 'clinic');
    assert.strictEqual((await r.f('init', path.join(link, 'gone.md'), '--run', 'x')).code, 2);
    assert.match((await r.f('init', path.join(r.dir, '..'), '--run', 'x')).err, /must be a file inside/);
  });

  test('line endings that git changed in the brief do not void the signature', async () => {
    const r = await signedRepo();
    r.write('docs/brief.md', '# Clinic booking\r\n');
    await r.ok('claim', 'ST-001', '--owner', 'a');
  });

  test('the unsigned contract already lists the checks from factory.json', async () => {
    const r = repo();
    r.write('.planning/factory.json', { version: 1, checks: ['npm test'] });
    await r.ok('init', 'docs/brief.md', '--run', 'clinic');
    await r.ok('import', 'stories.json');
    const text = fs.readFileSync(path.join(r.dir, '.planning/factory/clinic/contract.md'), 'utf8');
    assert.match(text, /NOT SIGNED[^]*\*\*Checks:\*\* `npm test`/);
  });

  test('a new project with no checks yet can be signed', async () => {
    const r = repo();
    r.write('package.json', {});
    await r.ok('init', 'docs/brief.md', '--run', 'clinic');
    await r.ok('import', 'stories.json');
    await r.ok('sign', '--how', 'chat');
    assert.match(fs.readFileSync(path.join(r.dir, '.planning/factory/clinic/contract.md'), 'utf8'), /none found yet/);
  });
});
