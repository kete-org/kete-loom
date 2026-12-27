'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { trackerContract, ITEMS } = require('./lib/tracker-contract');
const { repo } = require('./lib/factory-repo');

const SCRIPTS = path.join(__dirname, '..', 'skills', 'work-item-tracking', 'scripts');
const { openMarkdown } = require(path.join(SCRIPTS, 'markdown.js'));
const { problems } = require(path.join(SCRIPTS, 'work-item.js'));

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'kl-tracker-'));
const read = (dir, rel) => fs.readFileSync(path.join(dir, '.planning/backlog', rel), 'utf8');

trackerContract('markdown', () => openMarkdown(tmp()));

test('the backlog is folders a person can read, and the board links to them', () => {
  const dir = tmp();
  openMarkdown(dir).create(ITEMS);
  assert.match(read(dir, 'EPIC-01-accounts/ST-001-sign-up-with-email/story.md'), /^---\nid: ST-001\nepic: EPIC-01\ntitle: "Sign up: with email"\nstatus: todo\n/);
  const board = read(dir, 'BOARD.md');
  assert.match(board, /## To do \(2\)[\s\S]*\[ST-001 Sign up: with email\]\(EPIC-01-accounts\/ST-001-sign-up-with-email\/story\.md\)/);
  assert.match(board, /## In progress \(0\)/);
});

test('notes and fields a person added to a story survive an update', () => {
  const dir = tmp();
  const tracker = openMarkdown(dir);
  tracker.create(ITEMS);
  const rel = 'EPIC-01-accounts/ST-001-sign-up-with-email/story.md';
  fs.writeFileSync(path.join(dir, '.planning/backlog', rel), read(dir, rel).replace('priority: must', 'priority: must\nassignee: ama').concat('\n## Notes\n\nAsk legal about consent.\n'));
  const item = tracker.list().find((i) => i.key === 'ST-001');
  tracker.update('ST-001', { statusCategory: 'in_review' }, item.rev);
  assert.match(read(dir, rel), /assignee: ama[\s\S]*status: in_review|status: in_review[\s\S]*assignee: ama/);
  assert.match(read(dir, rel), /Ask legal about consent\./);
});

test('a story file that cannot be read is named instead of skipped', () => {
  const dir = tmp();
  const tracker = openMarkdown(dir);
  tracker.create(ITEMS);
  fs.writeFileSync(path.join(dir, '.planning/backlog/EPIC-01-accounts/ST-001-sign-up-with-email/story.md'), 'no frontmatter\n');
  assert.throws(() => tracker.list(), /ST-001-sign-up-with-email.*frontmatter/);
});

test('a title cannot break out of its field or its folder', () => {
  const dir = tmp();
  const tracker = openMarkdown(dir);
  const title = '../../x"\nstatus: done';
  tracker.create([{ ...ITEMS[0], title }]);
  const [item] = tracker.list();
  assert.deepStrictEqual([item.title, item.statusCategory], ['../../x" status: done', 'todo']);
  assert.deepStrictEqual(fs.readdirSync(dir), ['.planning']);
});

test('a story is ready only with testable criteria, a priority and a size up to M', () => {
  const good = ITEMS[1];
  assert.deepStrictEqual(problems(good), []);
  assert.match(problems({ ...good, acceptanceCriteria: [] })[0], /acceptance criteria/);
  assert.match(problems({ ...good, acceptanceCriteria: ['It should be fast'] })[0], /Given, when, then/i);
  assert.match(problems({ ...good, size: 'L' })[0], /split/);
  assert.match(problems({ ...good, priority: '' })[0], /priority/);
});

test('the command line creates, lists and checks a backlog', () => {
  const dir = tmp();
  spawnSync('git', ['init', '-q'], { cwd: dir });
  const cli = (...args) => spawnSync(process.execPath, [path.join(SCRIPTS, 'tracker.js'), ...args], { cwd: dir, encoding: 'utf8' });
  fs.writeFileSync(path.join(dir, 'items.json'), JSON.stringify(ITEMS));
  assert.deepStrictEqual(JSON.parse(cli('create', 'items.json').stdout)['r1:sign-in'], 'ST-002');
  assert.strictEqual(JSON.parse(cli('list').stdout).length, 3);
  assert.strictEqual(cli('check').status, 0);
  fs.writeFileSync(path.join(dir, 'vague.json'), JSON.stringify([{ ...ITEMS[2], externalKey: 'r1:v', title: 'Make it nice', acceptanceCriteria: [] }]));
  cli('create', 'vague.json');
  const bad = cli('check');
  assert.strictEqual(bad.status, 1);
  assert.match(bad.stdout, /ST-003 Make it nice: no acceptance criteria/);
});

// A signed run whose stories come from the Markdown backlog.
async function tracked() {
  const r = repo();
  const tracker = openMarkdown(r.dir);
  tracker.create([...ITEMS, { ...ITEMS[2], externalKey: 'r1:vague', title: 'Nicer page', acceptanceCriteria: [], dependsOn: [] }]);
  await r.ok('init', 'docs/brief.md', '--run', 'clinic');
  const imported = await r.ok('import');
  await r.ok('sign', '--how', 'chat');
  const item = (key) => tracker.list().find((i) => i.key === key);
  const edit = (key, from, to) => {
    const file = path.join(r.dir, item(key).url);
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace(from, to));
  };
  return { r, tracker, item, edit, imported, state: async (key) => (await r.ok('status')).stories[key].state };
}

test('import reads the backlog, and a vague story waits for a person', async () => {
  const { imported, state, item } = await tracked();
  assert.strictEqual(imported.stories, 3);
  assert.strictEqual(await state('ST-001'), 'ready');
  assert.strictEqual(await state('ST-003'), 'needs_info');
  assert.deepStrictEqual(item('ST-003').labels, ['kete:needs-info']);
});

test('the tracker follows the run, and parking asks its question once', async () => {
  const { r, tracker, item } = await tracked();
  await r.ok('claim', 'ST-001', '--owner', 'a');
  assert.deepStrictEqual([item('ST-001').statusCategory, item('ST-001').labels], ['in_progress', ['kete:working']]);
  await r.ok('park', 'ST-001', '--owner', 'a', '--reason', '1. Which SMS provider? (default: none)');
  assert.deepStrictEqual(item('ST-001').labels, ['kete:blocked']);
  await r.ok('reconcile');
  const notes = tracker.comments('ST-001');
  assert.strictEqual(notes.length, 1);
  assert.match(notes[0], /Which SMS provider[\s\S]*— Kete \(agent\)/);
});

test("labels that are not the factory's are left alone", async () => {
  const { r, item, edit } = await tracked();
  edit('ST-001', 'labels: []', 'labels: [mobile]');
  await r.ok('claim', 'ST-001', '--owner', 'a');
  assert.deepStrictEqual(item('ST-001').labels, ['mobile', 'kete:working']);
});

test('a story a person cancels mid-run is dropped before the next claim', async () => {
  const { r, edit, state, item } = await tracked();
  edit('ST-001', 'status: todo', 'status: cancelled');
  assert.strictEqual((await r.f('claim', 'ST-001', '--owner', 'a')).code, 1);
  assert.strictEqual(await state('ST-001'), 'parked');
  assert.strictEqual(item('ST-001').statusCategory, 'cancelled', 'the person has the last word');
});

test('a must story edited while it is being built is parked and needs a new signature', async () => {
  const { r, edit, state } = await tracked();
  await r.ok('claim', 'ST-001', '--owner', 'a');
  edit('ST-001', 'then I am signed in', 'then I get a confirmation email');
  const out = await r.ok('reconcile');
  assert.deepStrictEqual(out.changed, ['ST-001']);
  assert.strictEqual(await state('ST-001'), 'parked');
  assert.strictEqual((await r.ok('next', '--owner', 'a')).reason, 'unsigned');
});

test('stories added to the backlog during a run are reported, not started', async () => {
  const { r, tracker } = await tracked();
  tracker.create([{ ...ITEMS[2], externalKey: 'x', title: 'Export', dependsOn: [] }]);
  assert.deepStrictEqual((await r.ok('reconcile')).added, ['ST-004']);
  assert.strictEqual(Object.keys((await r.ok('status')).stories).length, 3);
});

test('preflight says when the chosen tracker is not available', async () => {
  const r = repo({ tracker: { kind: 'jira', project: 'CLINIC' } });
  await r.ok('init', 'docs/brief.md', '--run', 'clinic');
  const { code, out } = await r.f('preflight');
  assert.strictEqual(code, 1);
  assert.match(out.checks.find((c) => c.name === 'tracker').note, /jira tracker is not available/);
});

test('frontmatter the tracker does not understand is refused, not dropped', () => {
  const dir = tmp();
  const tracker = openMarkdown(dir);
  tracker.create(ITEMS);
  const file = path.join(dir, '.planning/backlog/EPIC-01-accounts/ST-002-sign-in/story.md');
  const good = fs.readFileSync(file, 'utf8');
  fs.writeFileSync(file, good.replace('depends_on: [ST-001]', 'depends_on:\n  - ST-001'));
  assert.throws(() => tracker.list(), /ST-002-sign-in.*- ST-001/);
  fs.writeFileSync(file, good.replace('labels: []', '# mine\nlabels: [mobile, "needs copy, legal"]\nDue-Date: friday'));
  const item = tracker.list().find((i) => i.key === 'ST-002');
  assert.deepStrictEqual(item.labels, ['mobile', 'needs copy, legal']);
  tracker.update('ST-002', { labels: item.labels }, item.rev);
  assert.deepStrictEqual(tracker.list().find((i) => i.key === 'ST-002').labels, item.labels);
});

test('Windows line endings do not change what a story says', () => {
  const { specOf } = require(path.join(SCRIPTS, 'work-item.js'));
  const dir = tmp();
  const tracker = openMarkdown(dir);
  tracker.create([ITEMS[0], { ...ITEMS[1], description: 'One line.\nAnother line.' }]);
  const get = () => tracker.list().find((i) => i.key === 'ST-001');
  const file = path.join(dir, get().url);
  const before = specOf(get());
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace(/\n/g, '\r\n'));
  assert.strictEqual(specOf(get()), before);
  tracker.update('ST-001', { statusCategory: 'in_review' }, get().rev);
  assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /[^\r]\n/, 'the line endings are kept');
});

test('a missing backlog is an error, not a reason to park everything', async () => {
  const { r, state } = await tracked();
  fs.renameSync(path.join(r.dir, '.planning/backlog'), path.join(r.dir, 'moved'));
  const { code, out } = await r.f('reconcile');
  assert.strictEqual(code, 1);
  assert.match(out.refused, /ST-001.*missing/);
  assert.strictEqual(await state('ST-001'), 'ready');
});

test('a story a person started themselves is left to them', async () => {
  const { r, edit, state, item } = await tracked();
  edit('ST-001', 'status: todo', 'status: in_progress');
  await r.ok('reconcile');
  assert.strictEqual(await state('ST-001'), 'parked');
  assert.strictEqual(item('ST-001').statusCategory, 'in_progress');
  await r.ok('answer', 'ST-001', '--how', 'chat');
  await r.ok('claim', 'ST-001', '--owner', 'a');
});

test('claims at the same time all end cleanly, also on the board', async () => {
  const { r, item } = await tracked();
  const codes = await Promise.all([...'abcdef'].map(async (o) => (await r.f('claim', 'ST-001', '--owner', o)).code));
  assert.deepStrictEqual(codes.sort(), [0, 1, 1, 1, 1, 1]);
  assert.deepStrictEqual(item('ST-001').labels, ['kete:working']);
});

test('a story cancelled while it is being built is not integrated', async () => {
  const { r, edit, state } = await tracked();
  await r.ok('claim', 'ST-001', '--owner', 'a');
  edit('ST-001', 'status: in_progress', 'status: cancelled');
  assert.match((await r.f('integrate', 'ST-001', '--owner', 'a')).out.refused, /parked/);
  assert.strictEqual(await state('ST-001'), 'parked');
});

const REQS = (rows) => `# Requirements\n\n## Accounts\n| ID | Requirement | Acceptance | Priority | Source | Status |\n|----|----|----|----|----|----|\n${rows.map((r) => `| ${r.join(' | ')} |`).join('\n')}\n\n## Deferred and dropped\n| ID | Reason | Decided |\n|----|----|----|\n| OLD-01 | not now | 2026-01-01 |\n`;
const story = (key, extra) => ({ type: 'story', key, title: key, priority: 'must', requirementIds: [], dependsOn: [], statusCategory: 'todo', ...extra });
const { coverage, cycles } = require(path.join(SCRIPTS, 'coverage.js'));

test('coverage names each must and should requirement without a story that builds it', () => {
  const text = REQS([['AUTH-01', 'Sign up', 'x', 'must', 'from brief', 'planned'], ['AUTH-02', 'Sign in', 'x', 'should', 'from answer', 'planned'], ['AUTH-03', 'Avatars', 'x', 'later', 'assumed', 'planned'], ['AUTH-04', 'Fax', 'x', 'must', 'from brief', 'dropped']]);
  const all = [story('ST-001', { requirementIds: ['AUTH-01'] }), story('ST-002', { requirementIds: ['AUTH-02'], priority: 'should' })];
  assert.deepStrictEqual(coverage(text, all), { requirements: 3, needed: 2, covered: 2, assumed: ['AUTH-03'], problems: [] });
  assert.match(coverage(text, all.slice(0, 1)).problems.join(), /AUTH-02 \(should\) has no story/);
  assert.match(coverage(text, [{ ...all[0], statusCategory: 'cancelled' }, all[1]]).problems.join(), /AUTH-01 \(must\) has no story/);
  assert.match(coverage(text, [{ ...all[0], priority: 'could' }, all[1]]).problems.join(), /AUTH-01 is a must, but only stories of a lower priority/);
});

test('coverage names stories nobody asked for, ids that do not exist and a requirement without a source', () => {
  const text = REQS([['AUTH-01', 'Sign up', 'x', 'must', 'from brief', 'planned'], ['AUTH-02', 'Sign in \\| out', 'x', 'later', '', 'planned']]);
  const found = coverage(text, [story('ST-001', { requirementIds: ['AUTH-01', 'NOPE-9'] }), story('ST-002')]).problems.join('\n');
  assert.match(found, /ST-001 names NOPE-9/);
  assert.match(found, /ST-002 names no requirement/);
  assert.match(found, /AUTH-02 has no source/);
  assert.throws(() => coverage('# nothing here', []), /no requirements table/);
  assert.match(coverage(REQS([['A-1', 'x', 'x', 'must', 'from brief', 'planned'], ['A-1', 'y', 'x', 'must', 'from brief', 'planned']]), []).problems.join(), /A-1 is used twice/);
});

test('stories that depend on each other in a circle are found', () => {
  assert.deepStrictEqual(cycles([story('A', { dependsOn: ['B'] }), story('B', { dependsOn: ['C'] }), story('C', { dependsOn: ['A'] }), story('D', { dependsOn: ['A'] })]), ['A -> B -> C -> A']);
  assert.deepStrictEqual(cycles([story('A', { dependsOn: ['B'] }), story('B')]), []);
});

test('the fixture backlog covers its whole brief, and preflight says when one does not', async () => {
  const fixture = path.join(__dirname, 'fixtures', 'factory-brief');
  const r = repo(null, { '.planning/REQUIREMENTS.md': fs.readFileSync(path.join(fixture, 'REQUIREMENTS.md'), 'utf8') });
  const run = (...a) => spawnSync(process.execPath, [path.join(SCRIPTS, 'tracker.js'), ...a], { cwd: r.dir, encoding: 'utf8' });
  assert.strictEqual(run('create', path.join(fixture, 'items.json')).status, 0);
  const [check, cover] = [run('check'), run('coverage')];
  assert.strictEqual(check.status, 0, check.stdout + check.stderr);
  assert.strictEqual(cover.status, 0, cover.stdout + cover.stderr);
  await r.ok('init', 'docs/brief.md', '--run', 'x');
  await r.ok('import');
  const good = await r.ok('preflight');
  assert.match(good.checks.find((c) => c.name === 'backlog').note, /every must and should requirement/);
  r.write('.planning/REQUIREMENTS.md', `${fs.readFileSync(path.join(fixture, 'REQUIREMENTS.md'), 'utf8')}\n## More\n| ID | Requirement | Acceptance | Priority | Source | Status |\n|--|--|--|--|--|--|\n| NEW-01 | x | y | must | from brief | planned |\n`);
  const bad = await r.f('preflight');
  assert.strictEqual(bad.code, 1);
  assert.match(bad.out.checks.find((c) => c.name === 'backlog').note, /NEW-01/);
});

const twoStories = async (config) => {
  const r = repo(config, { '.planning/note.md': 'x\n' });
  const run = (...a) => spawnSync(process.execPath, [path.join(SCRIPTS, 'tracker.js'), ...a], { cwd: r.dir, encoding: 'utf8' });
  r.write('items.json', ITEMS);
  assert.strictEqual(run('create', 'items.json').status, 0);
  await r.ok('init', 'docs/brief.md', '--run', 'x');
  return { ...r, tracker: openMarkdown(r.dir) };
};

test('one story can be imported alone, and work a person finished before counts as done', async () => {
  const r = await twoStories();
  assert.match((await r.f('import', '--story', 'ST-009')).out.refused, /ST-009/);
  assert.match((await r.f('import', '--story', 'ST-002')).out.refused, /ST-002 depends on ST-001/);
  const first = r.tracker.list().find((i) => i.key === 'ST-001');
  r.tracker.update('ST-001', { statusCategory: 'done' }, first.rev);
  assert.strictEqual((await r.ok('import', '--story', 'ST-002')).stories, 1);
  await r.ok('sign', '--how', 'chat');
  assert.strictEqual((await r.ok('claim', 'ST-002', '--owner', 'a')).state, 'claimed');
});

test('a person finishing a story of this run does not change the stories that depend on it', async () => {
  const r = await twoStories();
  await r.ok('import');
  await r.ok('sign', '--how', 'chat');
  const first = r.tracker.list().find((i) => i.key === 'ST-001');
  r.tracker.update('ST-001', { statusCategory: 'done' }, first.rev);
  const out = await r.ok('reconcile');
  assert.deepStrictEqual([out.closed, out.changed, out.signed], [['ST-001'], [], true]);
});

test('story gives a new session everything it needs, with what stopped the last attempt', async () => {
  const r = await twoStories();
  await r.ok('import');
  await r.ok('sign', '--how', 'chat');
  await r.ok('claim', 'ST-001', '--owner', 'a');
  await r.ok('park', 'ST-001', '--owner', 'a', '--reason', 'Which email provider?');
  await r.ok('answer', 'ST-001', '--reason', 'Use the console one', '--how', 'chat');
  const out = await r.ok('story', 'ST-001');
  assert.deepStrictEqual(out.acceptanceCriteria, ITEMS[1].acceptanceCriteria);
  assert.deepStrictEqual(out.history.map((h) => h.reason), ['Which email provider?', 'Use the console one']);
  assert.match(out.comments.join(), /Which email provider/);
  assert.strictEqual(out.worktree, null);
  assert.match((await r.f('story', 'nope')).out.refused, /no story nope/);
});

test('holdout scenarios live outside the repository', async () => {
  const r = await twoStories();
  const state = tmp();
  const at = spawnSync(process.execPath, [path.join(__dirname, '..', 'skills/software-factory/scripts/factory.js'), 'holdout', '--json'], { cwd: r.dir, encoding: 'utf8', env: { ...process.env, KETE_LOOM_STATE_DIR: state } });
  const { holdout } = JSON.parse(at.stdout);
  assert.ok(holdout.startsWith(state) && fs.existsSync(holdout));
});

test('a run for one story keeps its signature while the engine updates the story file', async () => {
  const r = await twoStories();
  const inside = (...a) => r.ok(...a, '--run', 'st-001');
  r.write('.planning/briefs/ST-001.md', '# Sign up\n');
  await inside('init', '.planning/briefs/ST-001.md');
  await inside('import', '--story', 'ST-001');
  await inside('sign', '--how', 'chat');
  await inside('claim', 'ST-001', '--owner', 'a');
  assert.strictEqual(r.tracker.list().find((i) => i.key === 'ST-001').statusCategory, 'in_progress');
  assert.strictEqual((await inside('next', '--owner', 'a')).action, 'continue');
});

test('a verdict covers every criterion in the tracker and every holdout scenario', async () => {
  const r = await twoStories({ checks: ['node ok.js'] });
  const state = tmp();
  const env = { ...process.env, KETE_LOOM_STATE_DIR: state };
  const f = (...a) => JSON.parse(spawnSync(process.execPath, [path.join(__dirname, '..', 'skills/software-factory/scripts/factory.js'), '--json', ...a], { cwd: r.dir, encoding: 'utf8', env }).stdout);
  f('import', '--story', 'ST-001');
  f('sign', '--how', 'chat');
  const me = ['--owner', 'a'];
  const { worktree } = f('claim', 'ST-001', ...me);
  const commit = (files) => {
    for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(worktree, name), text);
    spawnSync('git', ['add', '-A'], { cwd: worktree });
    spawnSync('git', ['commit', '-qm', 'x'], { cwd: worktree });
  };
  commit({ 'note.md': 'x\n' });
  f('gate', 'ST-001', 'plan', '--result', 'pass', '--evidence', 'note.md', ...me);
  f('advance', 'ST-001', 'planned', ...me);
  commit({ 'a.test.js': "require('./ok');\n" });
  f('lock-tests', 'ST-001', 'a.test.js', ...me, '--reason', 'the note is only for this test', '--', 'node', 'a.test.js');
  f('advance', 'ST-001', 'building', ...me);
  commit({ 'ok.js': '' });
  f('advance', 'ST-001', 'verifying', ...me);
  f('gate', 'ST-001', 'checks', ...me);
  f('advance', 'ST-001', 'reviewing', ...me);
  for (const g of ['spec-review', 'quality-review', 'security-review']) f('gate', 'ST-001', g, '--result', 'pass', '--evidence', 'note.md', ...me);
  const { commit: sha } = f('integrate', 'ST-001', ...me);
  assert.ok(sha);
  fs.writeFileSync(path.join(f('holdout').holdout, 'ST-001.md'), '## H1 the same email twice\n\n## H2 spaces\n');
  const criteria = ITEMS[1].acceptanceCriteria.map((_, i) => `AC${i + 1}`);
  const rows = (ids) => r.write('.planning/v.md', `Commit: ${sha}\n${ids.map((x) => `| ST-001 ${x} | PASS | seen |`).join('\n')}\n`);
  const epic = r.tracker.list().find((i) => i.key === 'ST-001').parentKey;
  const judge = () => f('gate', epic, 'product', '--result', 'pass', '--evidence', '.planning/v.md');
  rows(criteria);
  assert.match(judge().refused, /ST-001 H1, ST-001 H2/);
  rows([...criteria, 'H1', 'H2']);
  assert.strictEqual(judge().ok, true);
});
