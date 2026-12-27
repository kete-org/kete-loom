'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { trackerContract, ITEMS } = require('./lib/tracker-contract');
const { ENV, fakeJira, fakeAzure, fakeConfluence, install, serve } = require('./lib/fake-trackers');
const { repo } = require('./lib/factory-repo');

const DIR = path.join(__dirname, '..', 'skills', 'work-item-tracking', 'scripts');
const { openJira } = require(path.join(DIR, 'jira.js'));
const { openAzureBoards } = require(path.join(DIR, 'azure-boards.js'));
const { toHtml, fromHtml, toAdf, fromAdf } = require(path.join(DIR, 'text.js'));
const { client } = require(path.join(DIR, 'rest.js'));
const { openWiki } = require(path.join(DIR, 'wiki.js'));

const sleep = async () => {};
const jira = (fake) => (install(fake), openJira({ project: 'ABC' }, { env: ENV, sleep }));
const azure = (fake) => (install(fake), openAzureBoards({ project: 'Web Shop' }, { env: ENV, sleep }));
// A project whose workflow has no review, and a Jira that reads the two ends of a link the other way round.
const plain = { statuses: [['To Do', 'new'], ['Doing', 'indeterminate'], ['Done', 'done']], swapLinks: true };
const basic = { story: 'Issue', states: [['To Do', 'Proposed'], ['Doing', 'InProgress'], ['Done', 'Completed']], criteria: false };

trackerContract('jira', () => jira(fakeJira()));
trackerContract('jira without a review status', () => jira(fakeJira(plain)));
trackerContract('azure-boards', () => azure(fakeAzure()));
trackerContract('azure-boards, Basic process', () => azure(fakeAzure(basic)));

for (const [name, open] of [['jira', () => jira(fakeJira())], ['jira, plain', () => jira(fakeJira(plain))], ['azure', () => azure(fakeAzure())], ['azure, Basic', () => azure(fakeAzure(basic))]]) {
  test(`${name}: every working status is kept, with and without a state of its own`, async () => {
    const tracker = open();
    const key = (await tracker.create(ITEMS))['r1:sign-up'];
    for (const statusCategory of ['in_progress', 'in_review', 'in_progress', 'todo', 'in_review', 'done']) {
      const { rev } = (await tracker.list()).find((i) => i.key === key);
      await tracker.update(key, { statusCategory }, rev);
      const now = (await tracker.list()).find((i) => i.key === key);
      assert.deepStrictEqual([now.statusCategory, now.labels], [statusCategory, []]);
    }
  });
}

test('a story a person wrote is read in their words, and a native priority counts', async () => {
  const fake = fakeJira();
  const tracker = jira(fake);
  const { 'r1:sign-up': key } = await tracker.create(ITEMS);
  Object.assign(fake.find(key).fields, {
    labels: ['kete', 'mobile'], priority: { name: 'High' },
    description: { type: 'doc', version: 1, content: [
      { type: 'paragraph', content: [{ type: 'text', text: 'Book a ' }, { type: 'text', text: 'visit', marks: [{ type: 'strong' }] }] },
      { type: 'heading', attrs: { level: 3 }, content: [{ type: 'text', text: 'Acceptance Criteria' }] },
      { type: 'orderedList', content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Given a, when b, then c' }] }] }] },
    ] },
  });
  const item = (await tracker.list()).find((i) => i.key === key);
  assert.deepStrictEqual([item.description, item.acceptanceCriteria, item.priority, item.labels, item.size], ['Book a visit', ['Given a, when b, then c'], 'must', ['mobile'], '']);
});

test('text survives the way there and back, and never becomes markup', () => {
  const text = 'A <script>alert(1)</script> & "b"\nsecond line\n\n## Rules\n\n- one &lt; two\n- three\n\nEnd';
  assert.strictEqual(fromHtml(toHtml(text)), text);
  assert.strictEqual(fromAdf(toAdf(text)), text);
  assert.doesNotMatch(toHtml(text), /<script/);
  assert.doesNotMatch(toHtml('[x](javascript:alert(1))'), /href/);
  assert.match(toHtml('| a | b |\n|---|---|\n| 1 | 2 |'), /<th>a<\/th>[\s\S]*<td>2<\/td>/);
  assert.match(toHtml('```\n<b>\n```'), /<pre>&lt;b&gt;<\/pre>/);
});

test('requests: outages are told apart from refusals, a create is not sent twice, no token leaks', async () => {
  const seen = [];
  const reply = (...list) => {
    seen.length = 0;
    globalThis.fetch = async (url, init) => {
      seen.push(init);
      const r = list[Math.min(seen.length, list.length) - 1];
      if (r === 'gone') throw new TypeError('fetch failed');
      return new Response(r[1] || '{}', { status: r[0], headers: r[2] });
    };
  };
  const waits = [];
  const api = client({ service: 'X', base: 'https://x.test', auth: 'Basic c2VjcmV0', sleep: async (ms) => waits.push(ms) });
  reply([429, '', { 'retry-after': '7' }], [200, '{"a":1}']);
  assert.deepStrictEqual(await api('GET', '/a'), { a: 1 });
  assert.deepStrictEqual(waits, [7000]);
  assert.strictEqual(seen[0].redirect, 'manual');
  reply('gone');
  await assert.rejects(api('POST', '/a', {}), { code: 'TRACKER_DOWN' });
  assert.strictEqual(seen.length, 1);
  await assert.rejects(api('GET', '/a'), { code: 'TRACKER_DOWN' });
  assert.strictEqual(seen.length, 4);
  for (const status of [401, 203, 302]) {
    reply([status, '<html>']);
    await assert.rejects(api('GET', '/a'), (e) => /did not accept the sign-in/.test(e.message) && !/c2VjcmV0/.test(e.message));
  }
  reply([412]);
  await assert.rejects(api('PATCH', '/a', {}), { code: 'CONFLICT' });
  // A site name goes into the address that gets the token.
  assert.throws(() => openJira({ project: 'ABC' }, { env: { ...ENV, JIRA_SITE: 'evil.example/x?' } }), /plain name/);
  assert.throws(() => openJira({ project: 'ABC" OR 1=1' }, { env: ENV }), /project key/);
  assert.throws(() => openAzureBoards({ project: '../other' }, { env: ENV }), /not valid/);
  assert.throws(() => openAzureBoards({ project: 'Web' }, { env: { AZURE_DEVOPS_ORG: 'contoso' } }), /AZURE_DEVOPS_EXT_PAT/);
});

test('wikis: pages are written below one page, updated in place, and a page a person touched is left alone', async () => {
  const confluence = fakeConfluence();
  const shop = fakeAzure();
  install(confluence, shop);
  Object.assign(process.env, ENV);
  for (const [wiki, edit] of [
    [openWiki({ kind: 'confluence', space: 'ENG' }), () => Object.assign(confluence.pages[1].version, { number: 5, message: 'typo' })],
    [openWiki({ kind: 'azure-wiki', space: 'Docs', project: 'Web Shop' }), () => (shop.pages['/Run/Spec A B'].content = shop.pages['/Run/Spec A B'].content.replace('two', 'three'))],
  ]) {
    const top = await wiki.put('Run', 'About', 'brief.md');
    await wiki.put('Spec: A/B', '# Spec\n\none', 'spec.md', top.id);
    assert.match((await wiki.put('Spec: A/B', '# Spec\n\ntwo', 'spec.md', top.id)).url, /^https:\/\//);
    assert.ok(await wiki.put('Spec: A/B', '# Spec\n\ntwo', 'spec.md', top.id), 'a third time');
    edit();
    await assert.rejects(wiki.put('Spec: A/B', '# Spec\n\nfour', 'spec.md', top.id), /edited by a person/);
  }
  assert.strictEqual(confluence.pages.length, 2);
  assert.strictEqual(confluence.pages[1].parentId, '1');
  confluence.pages.push({ id: '3', spaceId: '77', title: 'Home', body: { storage: { value: 'hand written' } }, version: { number: 1, message: '' } });
  await assert.rejects(openWiki({ kind: 'confluence', space: 'ENG' }).put('Home', 'x', 'x.md'), /written or edited by a person/);
});

for (const [kind, project, make, cancelled, label] of [
  ['jira', 'ABC', fakeJira, 'Cancelled', (f, k) => f.find(k).fields.labels.join()],
  ['azure-boards', 'Web Shop', fakeAzure, 'Removed', (f, k) => f.find(k).fields['System.Tags']],
]) {
  test(`${kind}: a run shows its work there, drops a cancelled story, and goes on while the tracker is away`, async () => {
    const fake = make();
    const server = await serve(fake, fakeConfluence());
    const saved = { ...process.env };
    Object.assign(process.env, server.env);
    try {
      const r = repo({ tracker: { kind, project }, checks: ['node check.js'], wiki: { kind: 'confluence', space: 'ENG' } }, { 'check.js': "require('fs').writeFileSync('seen.txt', Object.keys(process.env).filter((k) => /TOKEN|_PAT$/.test(k) && /JIRA|AZURE/.test(k)).join());\n", '.gitignore': 'seen.txt\nitems.json\n' });
      r.write('items.json', ITEMS);
      const create = () => require('child_process').spawn(process.execPath, [path.join(DIR, 'tracker.js'), '--kind', kind, '--project', project, 'create', 'items.json'], { cwd: r.dir, stdio: ['ignore', 'pipe', 'inherit'] });
      const run = (p) => new Promise((res) => { let out = ''; p.stdout.on('data', (d) => (out += d)); p.on('close', () => res(JSON.parse(out))); });
      const keys = await run(create());
      const [up, signIn] = [keys['r1:sign-up'], keys['r1:sign-in']];
      await r.ok('init', 'docs/brief.md', '--run', 'shop');
      assert.deepStrictEqual((await r.ok('import')).warning, undefined);
      await r.ok('import');
      assert.strictEqual(Object.keys(await run(create())).length, 3, 'a second create makes nothing new');
      assert.strictEqual((fake.issues || fake.items).length, 3);
      await r.ok('sign', '--how', 'chat');
      await r.ok('claim', up, '--owner', 'me');
      assert.match(label(fake, up), /kete:working/);

      // The tracker goes away: the run goes on with what it knows, and says so.
      server.state.down = true;
      const parked = await r.ok('park', up, '--owner', 'me', '--reason', 'Which SMS provider?');
      assert.match(parked.warning, /does not show this yet/);
      assert.strictEqual((await r.ok('story', up)).title, 'Sign up: with email');
      server.state.down = false;
      await r.ok('reconcile');
      assert.match(label(fake, up), /kete:blocked/);
      assert.strictEqual(fake.find(up).comments.length, 1);
      await r.ok('reconcile');
      assert.strictEqual(fake.find(up).comments.length, 1, 'the question is asked once');

      fake.set(signIn, cancelled);
      assert.deepStrictEqual((await r.ok('reconcile')).closed, [signIn]);
      assert.strictEqual((await r.ok('status')).stories[signIn].state, 'parked');

      assert.strictEqual((await r.ok('publish', 'docs/brief.md')).pages.length, 2);
      assert.strictEqual((await r.f('publish', '../x.md')).code, 2);
    } finally {
      for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
      Object.assign(process.env, saved);
      await server.close();
    }
  });
}

test("the project's own checks never see the tracker's token", () => {
  const { runCommand } = require('../skills/software-factory/scripts/gates.js');
  const log = path.join(fs.mkdtempSync(path.join(require('os').tmpdir(), 'kl-token-')), 'log');
  process.env.JIRA_API_TOKEN = 'test-only';
  runCommand(['node', '-p', 'String(process.env.JIRA_API_TOKEN)'], path.dirname(log), log, 1);
  assert.match(fs.readFileSync(log, 'utf8'), /^undefined$/m);
});

test('one item the workflow cannot move does not hide the others, and its labels still change', async () => {
  const { push } = require('../skills/software-factory/scripts/tracking.js');
  // No way back to a status of the category "new".
  const fake = fakeJira({ statuses: [['Doing', 'indeterminate'], ['Done', 'done']] });
  const tracker = jira(fake);
  const keys = await tracker.create(ITEMS);
  const [a, b] = [keys['r1:sign-up'], keys['r1:sign-in']];
  const story = (id, more) => ({ id, key: id, attempt: 1, ...more });
  const warning = await push(tracker, () => ({ run: 'r', stories: { [a]: story(a, { state: 'needs_info', reason: 'Which one?' }), [b]: story(b, { state: 'building' }) } }));
  assert.match(warning, /no step from "Doing" to todo/);
  assert.match(fake.find(a).fields.labels.join(), /kete:needs-info/);
  assert.match(fake.find(b).fields.labels.join(), /kete:working/);
  assert.strictEqual(fake.find(a).comments.length, 1);
});

test('a token with a line break is refused by name and never shown', () => {
  assert.throws(() => openAzureBoards({ project: 'Web' }, { env: { AZURE_DEVOPS_ORG: 'contoso', AZURE_DEVOPS_TOKEN: 'hidden\nxyz' } }), (e) => /AZURE_DEVOPS_TOKEN/.test(e.message) && !/hidden/.test(e.message));
});
