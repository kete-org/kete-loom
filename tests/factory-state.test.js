'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const SCRIPTS = path.join(__dirname, '..', 'skills', 'software-factory', 'scripts');
const { STATES, MOVES, ACTIVE, GATES, apply, next, settle, Refused } = require(path.join(SCRIPTS, 'state.js'));
const { openStore } = require(path.join(SCRIPTS, 'store.js'));
const { report } = require(path.join(SCRIPTS, 'report.js'));

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'kl-factory-'));
const T0 = Date.parse('2026-01-01T00:00:00Z');
const CONFIG = {
  mode: 'auto', parallel: 1,
  budget: { sessions: 60, hours: 8, storyMinutes: 60 },
  caps: { reviewRounds: 3, storyAttempts: 2, epicRounds: 3, sameError: 3 },
};
const story = (id, extra = {}) => ({ id, title: id, epic: 'EPIC-01', priority: 'must', size: 'S', requirements: [], dependsOn: [], spec: 'x', state: 'ready', ...extra });
const ev = (type, data = {}, at = T0) => ({ type, at, by: 'engine', ...data });

// Applies events in order from an empty state.
const run = (events, from = null) => events.reduce(apply, from);
const started = (stories = [story('ST-001')], config = CONFIG) =>
  run([ev('init', { run: 'r1', base: 'main', config, contract: 'h1' }), ev('imported', { stories }), ev('signed', { contract: 'h1', config, how: 'terminal' })]);
const claim = (id, owner = 'a', at = T0) => ev('claimed', { story: id, owner, contract: 'h1' }, at);
const move = (id, to, extra = {}) => ev('moved', { story: id, to, owner: 'a', ...extra });
const gate = (id, name, tree, result = 'pass') => ev('gate', { story: id, gate: name, tree, result, owner: 'a' });
const LOCK = ev('locked', { story: 'ST-001', owner: 'a', files: { 't.js': 'b1' }, command: ['t'], exit: 1, commit: 'c0' });

const judge = (target, g, result = 'pass', extra = {}) => ev('judged', { target, gate: g, result, tree: 't1', contract: 'h1', by: 'agent', ...(result === 'fail' ? { reason: 'AC1 failed' } : {}), ...extra });
const RELEASE_PASS = ['clean-clone', 'product', 'security', 'docs'].map((g) => judge('release', g));
const EPIC_PASS = ['product', 'review'].map((g) => judge('EPIC-01', g));
const ask = (s) => next(s, { now: T0, owner: 'a' });

// The events that take ST-001 from ready to integrated.
const HAPPY = [
  claim('ST-001'), gate('ST-001', 'plan', null), move('ST-001', 'planned'), LOCK, move('ST-001', 'building'), move('ST-001', 'verifying'),
  gate('ST-001', 'checks', 't1'), move('ST-001', 'reviewing', { tree: 't1' }),
  gate('ST-001', 'integration', 't1'), move('ST-001', 'integrated', { tree: 't1', commit: 'm1', contract: 'h1' }),
];

test('a story reaches integrated only through every gate', () => {
  assert.strictEqual(run(HAPPY, started()).stories['ST-001'].state, 'integrated');
  // Dropping any one gate or the lock makes a later step refuse.
  HAPPY.forEach((e, i) => {
    if (e.type !== 'gate' && e.type !== 'locked') return;
    assert.throws(() => run(HAPPY.filter((_, j) => j !== i), started()), Refused, `without ${e.gate || 'the test lock'}`);
  });
});

test('a gate for other code does not count', () => {
  const to = HAPPY.findIndex((e) => e.to === 'reviewing');
  const s = run(HAPPY.slice(0, to), started());
  assert.throws(() => apply(s, move('ST-001', 'reviewing', { tree: 't2' })), /checks/);
});

test('a failed review overrides an earlier pass', () => {
  const at = HAPPY.findIndex((e) => e.gate === 'integration');
  const s = run([...HAPPY.slice(0, at), gate('ST-001', 'spec-review', 't1'), gate('ST-001', 'spec-review', 't1', 'fail')], started());
  assert.throws(() => run(HAPPY.slice(at), s), /spec-review/);
});

test('security is judged once, for the release; a review of one story is extra, and counts when it fails', () => {
  const at = HAPPY.findIndex((e) => e.gate === 'integration');
  const upTo = (...more) => run([...HAPPY.slice(0, at), ...more], started());
  // Runs of 0.12.0 have this gate for every story, and must still load.
  assert.strictEqual(run(HAPPY.slice(at), upTo(gate('ST-001', 'security-review', 't1'))).stories['ST-001'].state, 'integrated');
  assert.throws(() => run(HAPPY.slice(at), upTo(gate('ST-001', 'security-review', 't1', 'fail'))), /security-review/);
  assert.strictEqual(run(HAPPY.slice(at), upTo(gate('ST-001', 'security-review', 't0', 'fail'))).stories['ST-001'].state, 'integrated', 'a verdict on older code is history');
  const shown = (s) => report({ ...s, config: { ...s.config, git: { integration: 'factory/{run}/integration' } } }, T0);
  const built = run([...HAPPY, ...EPIC_PASS], started());
  assert.ok(ask(built).gates.includes('security'));
  assert.match(shown(built), /NOT FINISHED[^\n]*Not reviewed yet:\*\* security/);
  const done = run(RELEASE_PASS, built);
  assert.strictEqual(ask(done).reason, 'done');
  assert.doesNotMatch(shown(done), /Not reviewed yet/);
});

test('an epic needs its code reviewed, once for all its stories, unless each had a review of its own', () => {
  const s = run([...HAPPY, judge('EPIC-01', 'product')], started());
  assert.deepStrictEqual(ask(s), { action: 'evaluate', target: 'EPIC-01', gates: ['review'] });
  assert.throws(() => apply(s, judge('release', 'docs')), /every epic has passed/);
  assert.strictEqual(ask(apply(s, judge('EPIC-01', 'review'))).target, 'release');
  const both = run([...HAPPY, ...['product', 'review'].map((g) => judge('EPIC-01', g, 'fail'))], started());
  assert.deepStrictEqual(ask(both), { action: 'fix', target: 'EPIC-01', gates: ['product', 'review'] }, 'one repair round for both');
  assert.strictEqual(both.judged['EPIC-01'].rounds, 1);
  // The log of a 0.12.0 run: every story reviewed, no epic review.
  const at = HAPPY.findIndex((e) => e.gate === 'integration');
  const reviewed = (gates) => run([...HAPPY.slice(0, at), ...gates.map((g) => gate('ST-001', g, 't1')), ...HAPPY.slice(at), judge('EPIC-01', 'product')], started());
  assert.strictEqual(ask(run(RELEASE_PASS, reviewed(['spec-review', 'quality-review', 'security-review']))).reason, 'done');
  assert.deepStrictEqual(ask(reviewed(['spec-review'])).gates, ['review']);
});

test('no transition outside the table is accepted from any state', () => {
  const base = run(HAPPY, started()).stories['ST-001'];
  for (const from of STATES) for (const to of STATES) {
    if (MOVES[from].includes(to)) continue;
    const s = started();
    s.stories['ST-001'] = { ...base, state: from, lease: { owner: 'a', until: T0 + 1e6 } };
    assert.throws(() => apply(s, move('ST-001', to, { by: 'person', tree: 't1' })), Refused, `${from} -> ${to}`);
  }
});

test('random event sequences never break the invariants', () => {
  // A small seeded generator, so a failure can be repeated.
  let seed = 42;
  const rnd = (n) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return Math.floor((seed / 4294967296) * n);
  };
  const ids = ['ST-001', 'ST-002'];
  let accepted = 0;
  let integrated = 0;
  for (let round = 0; round < 100; round++) {
    let s = started([story(ids[0]), story(ids[1], { dependsOn: ['ST-001'] })]);
    for (let i = 0; i < 400; i++) {
      const id = ids[rnd(2)];
      const { lease, state } = s.stories[id];
      // Mostly the right owner, gate and code, or no story would ever get to the end.
      const owner = lease && rnd(8) ? lease.owner : 'ab'[rnd(2)];
      const tree = rnd(12) ? 't0' : 't1';
      const all = Object.keys(GATES);
      const names = rnd(6) ? all.filter((g) => GATES[g] === state) : all;
      const pick = [
        () => claim(id, owner), () => ({ ...LOCK, story: id, owner }),
        // Mostly moves the table allows, or the runs would hardly get anywhere.
        () => ({ ...move(id, rnd(10) ? MOVES[s.stories[id].state][0] || 'ready' : STATES[rnd(STATES.length)], { tree, commit: 'c', contract: 'h1', reason: `r${rnd(9)}` }), owner, by: rnd(6) ? 'agent' : 'person' }),
        () => ({ ...gate(id, names[rnd(names.length)] || 'plan', tree, rnd(8) ? 'pass' : 'fail'), owner }),
      ][rnd(4)]();
      let after;
      try {
        after = apply(s, pick);
      } catch (e) {
        assert.ok(e instanceof Refused, e.stack);
        continue;
      }
      accepted++;
      const [was, is] = [s.stories[id], after.stories[id]];
      if (was.state !== is.state) assert.ok(MOVES[was.state].includes(is.state), `${was.state} -> ${is.state}`);
      if (is.state === 'integrated' && was.state !== 'integrated') {
        for (const g of ['checks', 'integration']) assert.deepStrictEqual([is.gates[g].result, is.gates[g].tree], ['pass', tree]);
        assert.ok(is.locks);
        integrated++;
      }
      assert.strictEqual(Boolean(is.lease), ACTIVE.includes(is.state), 'exactly the active stories hold a lease');
      assert.ok(is.tries <= CONFIG.caps.storyAttempts);
      s = after;
    }
  }
  assert.ok(accepted > 500 && integrated > 20, `only ${accepted} events accepted, ${integrated} stories integrated`);
});

test('a live lease keeps others out, and an expired one can be taken over', () => {
  const s = run([claim('ST-001', 'a')], started());
  assert.throws(() => apply(s, claim('ST-001', 'b', T0 + 59 * 60000)), /held by a/);
  assert.throws(() => apply(s, move('ST-001', 'planned', { owner: 'b' })), /held by a/);
  const taken = apply(s, claim('ST-001', 'b', T0 + 61 * 60000)).stories['ST-001'];
  assert.deepStrictEqual([taken.lease.owner, taken.state, taken.attempt], ['b', 'claimed', 1]);
});

test('three review rounds allow one re-plan and then refuse more rework', () => {
  const toReview = [LOCK, move('ST-001', 'building'), move('ST-001', 'verifying')];
  let s = run([...HAPPY.slice(0, 3), ...toReview], started());
  const rework = [move('ST-001', 'building'), move('ST-001', 'verifying')];
  s = run([...rework, ...rework, ...rework], s);
  assert.throws(() => apply(s, move('ST-001', 'building')), /3 review rounds/);
  s = apply(s, move('ST-001', 'claimed'));
  assert.throws(() => apply(s, move('ST-001', 'planned')), /plan gate/, 'the new plan is checked again');
  s = run([gate('ST-001', 'plan', null), move('ST-001', 'planned'), ...toReview, ...rework, ...rework, ...rework], s);
  assert.throws(() => apply(s, move('ST-001', 'building')), /3 review rounds/);
  assert.throws(() => apply(s, move('ST-001', 'claimed')), /already re-planned/);
});

test('a failed story is retried once and then parked', () => {
  const fail = (s) => {
    s = apply(s, move('ST-001', 'failed', { reason: 'boom' }));
    return settle(s).map((e) => ({ ...e, at: T0, by: 'engine' })).reduce(apply, s);
  };
  let s = fail(run([claim('ST-001')], started()));
  assert.strictEqual(s.stories['ST-001'].state, 'ready');
  s = fail(apply(s, claim('ST-001')));
  assert.strictEqual(s.stories['ST-001'].state, 'parked');
  assert.match(s.stories['ST-001'].reason, /boom/);
});

test('next follows dependencies, then priority, then order', () => {
  const s = started([story('ST-003'), story('ST-001', { priority: 'should' }), story('ST-002', { dependsOn: ['ST-003'] })]);
  assert.deepStrictEqual(next(s, { now: T0, owner: 'a' }), { action: 'claim', story: 'ST-003' });
  const held = apply(s, claim('ST-003'));
  assert.strictEqual(next(held, { now: T0, owner: 'a' }).action, 'continue');
  assert.strictEqual(next(held, { now: T0, owner: 'b' }).action, 'wait');
  assert.deepStrictEqual(next(held, { now: T0 + 61 * 60000, owner: 'b' }), { action: 'claim', story: 'ST-003', takeover: true });
});

test('next stops for an unsigned contract, a spent budget, parked work, repeated failures and the end', () => {
  const why = (s, now = T0) => next(s, { now, owner: 'a' }).reason;
  const unsigned = run([ev('init', { run: 'r1', base: 'main', config: CONFIG, contract: 'h1' }), ev('imported', { stories: [story('ST-001')] })]);
  assert.strictEqual(why(unsigned), 'unsigned');
  assert.throws(() => apply(unsigned, claim('ST-001')), /not signed/);
  assert.throws(() => apply(started(), { ...claim('ST-001'), contract: 'h2' }), /changed since it was signed/);
  assert.strictEqual(why(started(), T0 + 9 * 3600000), 'budget');
  assert.throws(() => apply(started(), claim('ST-001', 'a', T0 + 9 * 3600000)), /budget/);
  const parked = apply(started([story('ST-001'), story('ST-002', { dependsOn: ['ST-001'] })]), move('ST-001', 'parked', { reason: 'needs a key' }));
  assert.strictEqual(why(parked), 'parked_only');
  // Integrated is not finished: the epic and the release still have to be judged.
  assert.deepStrictEqual(next(run(HAPPY, started()), { now: T0, owner: 'a' }), { action: 'evaluate', target: 'EPIC-01', gates: ['product', 'review'] });
  assert.strictEqual(why(run([...HAPPY, ...EPIC_PASS, ...RELEASE_PASS], started())), 'done');
  const four = started(['1', '2', '3', '4'].map((n) => story(`ST-00${n}`)));
  const same = run(['1', '2', '3'].map((n) => move(`ST-00${n}`, 'parked', { reason: `npm ERR! code ${n}` })), four);
  assert.strictEqual(why(same), 'same_failure');
});

test('the release waits for every epic, and all its gates have to pass on the same code', () => {
  const s = run(HAPPY, started());
  assert.throws(() => apply(s, judge('release', 'docs')), /every epic has passed/);
  const epic = run(EPIC_PASS, s);
  // The only epic is the whole product, so its verdict on this code is not asked for twice.
  assert.deepStrictEqual(ask(epic), { action: 'evaluate', target: 'release', gates: ['clean-clone', 'security', 'docs'] });
  assert.strictEqual(ask(run(['clean-clone', 'security', 'docs'].map((g) => judge('release', g)), epic)).reason, 'done');
  assert.deepStrictEqual(ask(apply(epic, judge('release', 'clean-clone', 'pass', { tree: 't2' }))).gates, ['product', 'security', 'docs'], 'other code needs its own verdict');
  const mixed = run([...RELEASE_PASS.slice(0, 3), judge('release', 'docs', 'pass', { tree: 't2' })], epic);
  assert.deepStrictEqual(ask(mixed).gates, ['clean-clone', 'product', 'security']);
});

test('with two epics the release is judged as one product', () => {
  const second = HAPPY.map((e) => (e.story ? { ...e, story: 'ST-002' } : e));
  const s = run([...HAPPY, ...EPIC_PASS, ...second, ...EPIC_PASS.map((e) => ({ ...e, target: 'EPIC-02' }))], started([story('ST-001'), story('ST-002', { epic: 'EPIC-02' })]));
  assert.deepStrictEqual(ask(s), { action: 'evaluate', target: 'release', gates: ['clean-clone', 'product', 'security', 'docs'] });
});

test('a failed epic asks for fix stories, which need no new signature but stay in that epic', () => {
  const failed = run([...HAPPY, judge('EPIC-01', 'product', 'fail')], started());
  assert.deepStrictEqual(ask(failed), { action: 'fix', target: 'EPIC-01', gates: ['product'] });
  assert.throws(() => apply(failed, judge('EPIC-01', 'product')), /asking again/);
  const fix = (x, target = 'EPIC-01') => ev('fixed', { target, stories: [x] });
  assert.throws(() => apply(failed, fix(story('ST-009', { epic: 'EPIC-02' }))), /stays in that epic/);
  assert.throws(() => apply(failed, fix(story('ST-001'))), /already in the run/);
  assert.throws(() => apply(run(HAPPY, started()), fix(story('ST-009'))), /no failed check/);
  const fixed = apply(failed, fix(story('ST-009')));
  assert.strictEqual(fixed.contract.signed, true);
  assert.deepStrictEqual(ask(fixed), { action: 'claim', story: 'ST-009' });
});

test('an epic that keeps failing is parked, and only a person puts it back', () => {
  const s = run([...HAPPY, ...['t1', 't2', 't3'].map((tree) => judge('EPIC-01', 'product', 'fail', { tree }))], started());
  assert.match(s.judged['EPIC-01'].parked, /3 rounds/);
  assert.strictEqual(ask(s).reason, 'parked_only');
  assert.throws(() => apply(s, ev('reopened', { target: 'EPIC-01' })), /person/);
  assert.strictEqual(ask(apply(s, ev('reopened', { target: 'EPIC-01', by: 'person' }))).action, 'evaluate');
});

test('a story added after an epic passed makes it be judged again', () => {
  const s = run([...HAPPY, ...EPIC_PASS], started([story('ST-001'), story('ST-002', { priority: 'should', state: 'needs_info' })]));
  assert.strictEqual(ask(s).target, 'release', 'an unclear should does not hold the epic up');
  const more = run([ev('moved', { story: 'ST-002', to: 'ready', by: 'person' }), ...HAPPY.map((e) => (e.story ? { ...e, story: 'ST-002' } : e))], s);
  assert.deepStrictEqual(ask(more), { action: 'evaluate', target: 'EPIC-01', gates: ['product', 'review'] });
});

test('a must that is parked, also through what it depends on, keeps its epic from being judged', () => {
  const s = run([...HAPPY, move('ST-002', 'parked', { reason: 'needs a key' })], started([story('ST-001'), story('ST-002', { priority: 'should' }), story('ST-003', { dependsOn: ['ST-002'] })]));
  assert.strictEqual(ask(s).reason, 'parked_only');
  assert.throws(() => apply(s, judge('EPIC-01', 'product')), /judged when/);
});

test('paused time does not use the budget', () => {
  const s = run([ev('run', { to: 'paused' }), ev('run', { to: 'running' }, T0 + 9 * 3600000)], started());
  assert.strictEqual(next(s, { now: T0 + 10 * 3600000, owner: 'a' }).action, 'claim');
});

function storeWith(events) {
  const store = openStore(path.join(tmp(), 'run'));
  store.transact(() => events);
  return store;
}
const FULL = [ev('init', { run: 'r1', base: 'main', config: CONFIG, contract: 'h1' }), ev('imported', { stories: [story('ST-001')] }), ev('signed', { contract: 'h1', config: CONFIG, how: 'terminal' }), ...HAPPY];

test('cutting the event log at any byte leaves a state that some prefix of events gives', () => {
  const store = storeWith(FULL);
  const file = path.join(store.dir, 'events.jsonl');
  const whole = fs.readFileSync(file);
  const prefixes = store.load().events.map((_, i, all) => JSON.stringify(all.slice(0, i + 1).reduce(apply, null)));
  for (let n = 0; n < whole.length; n += 7) {
    fs.writeFileSync(file, whole.subarray(0, n));
    const lines = whole.subarray(0, n).toString().split('\n').length - 1;
    const { state } = store.rebuild();
    assert.strictEqual(state ? JSON.stringify(state) : undefined, prefixes[lines - 1]);
    assert.strictEqual(fs.readFileSync(file).length, whole.subarray(0, n).lastIndexOf(10) + 1, 'the cut-off line is gone');
  }
});

test('rebuild restores a lost or damaged state file', () => {
  const store = storeWith(FULL);
  const file = path.join(store.dir, 'state.json');
  const good = fs.readFileSync(file, 'utf8');
  fs.writeFileSync(file, '{');
  store.rebuild();
  assert.strictEqual(fs.readFileSync(file, 'utf8'), good);
});

test('an edited event log is refused, naming the line', () => {
  const store = storeWith(FULL);
  const file = path.join(store.dir, 'events.jsonl');
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('"result":"pass"', '"result":"fail"'));
  assert.throws(() => store.load(), /line \d+/);
  assert.throws(() => store.transact(() => []), /line \d+/);
});

test('a refused event writes nothing', () => {
  const store = storeWith(FULL.slice(0, 3));
  const before = fs.readFileSync(path.join(store.dir, 'events.jsonl'), 'utf8');
  assert.throws(() => store.transact(() => [claim('ST-001'), move('ST-001', 'integrated')]), Refused);
  assert.strictEqual(fs.readFileSync(path.join(store.dir, 'events.jsonl'), 'utf8'), before);
  store.transact(() => [claim('ST-001')]);
});

test('the lock of a dead process is taken over', () => {
  const store = storeWith(FULL.slice(0, 3));
  fs.writeFileSync(path.join(store.dir, 'lock'), JSON.stringify({ pid: 2 ** 30, id: 'gone' }));
  store.transact(() => [claim('ST-001')]);
  assert.ok(!fs.existsSync(path.join(store.dir, 'lock')));
});

test('when several processes claim one story, exactly one wins', async () => {
  const store = storeWith(FULL.slice(0, 3));
  const code = `
    const { openStore } = require(${JSON.stringify(path.join(SCRIPTS, 'store.js'))});
    const at = ${T0};
    try { openStore(process.argv[1]).transact(() => [{ type: 'claimed', at, by: 'agent', story: 'ST-001', owner: process.argv[2], contract: 'h1' }]); process.stdout.write('won'); }
    catch (e) { process.stdout.write(e.name); }`;
  const results = await Promise.all([...'abcdef'].map((owner) => new Promise((done) => {
    let out = '';
    const p = spawn(process.execPath, ['-e', code, store.dir, owner]);
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (out += d));
    p.on('close', () => done(out));
  })));
  assert.deepStrictEqual(results.sort(), ['Refused', 'Refused', 'Refused', 'Refused', 'Refused', 'won']);
  assert.strictEqual(store.load().events.filter((e) => e.type === 'claimed').length, 1);
});

test('a process killed while writing leaves a run that opens and goes on', async () => {
  const store = storeWith(FULL.slice(0, 3));
  // Records decisions as fast as it can until it is killed.
  const code = `
    const store = require(${JSON.stringify(path.join(SCRIPTS, 'store.js'))}).openStore(process.argv[1]);
    for (;;) { store.transact(() => [{ type: 'decided', by: 'agent', text: 'x' }]); process.stdout.write('.'); }`;
  let last = store.load().events.length;
  for (let i = 0; i < 6; i++) {
    let written = 0;
    await new Promise((done) => {
      const p = spawn(process.execPath, ['-e', code, store.dir]);
      p.stdout.on('data', (d) => {
        written += d.length;
        if (written > 3 + i) p.kill('SIGKILL');
      });
      p.on('close', done);
    });
    const { state, events } = store.rebuild();
    assert.ok(events.length >= last + written, 'nothing that was reported as written is lost');
    assert.strictEqual(JSON.stringify(state), JSON.stringify(events.reduce(apply, null)));
    last = events.length;
  }
  store.transact(() => [claim('ST-001')]);
});

test('in parallel, stories that change the same files wait for each other without losing an attempt', () => {
  const s = started([story('ST-001'), story('ST-002'), story('ST-003')], { ...CONFIG, parallel: 3 });
  const plan = (id, owner, files) => [ev('claimed', { story: id, owner, contract: 'h1' }), ev('gate', { story: id, gate: 'plan', result: 'pass', owner }), ev('moved', { story: id, to: 'planned', owner, files })];
  assert.throws(() => run(plan('ST-001', 'a'), s), /name the files/);
  const one = run(plan('ST-001', 'a', ['package.json', 'src/a.js']), s);
  // A lockfile belongs to its manifest, a folder holds what is in it, and letter case makes no difference.
  for (const files of [['package-lock.json'], ['src/'], ['SRC/A.js']]) assert.throws(() => run(plan('ST-002', 'b', files), one), /same files as ST-001/);
  for (const files of [['app/package.json'], ['src/a.jsx'], ['src/ab/']]) assert.strictEqual(run(plan('ST-002', 'b', files), one).stories['ST-002'].state, 'planned');
  const [claimed, gated] = plan('ST-002', 'b', []);
  const waiting = run([claimed, gated, ev('waiting', { story: 'ST-002', owner: 'b', files: ['src/'], reason: 'waits' })], one);
  assert.deepStrictEqual([waiting.stories['ST-002'].state, waiting.stories['ST-002'].tries], ['ready', 0]);
  assert.throws(() => run([claimed], waiting), /same files as ST-001/);
  assert.strictEqual(next(waiting, { now: T0, owner: 'b' }).story, 'ST-003');
  const free = run([ev('moved', { story: 'ST-001', to: 'parked', by: 'person', reason: 'x' })], waiting);
  assert.strictEqual(next(free, { now: T0, owner: 'b' }).story, 'ST-002');
  assert.throws(() => run([claimed, ev('waiting', { story: 'ST-002', owner: 'b', files: ['x'], reason: 'w' })], one), /nothing to wait for/);
});
