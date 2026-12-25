'use strict';

// What every tracker adapter must do. Each adapter's test calls this with a function that opens an empty tracker.

const test = require('node:test');
const assert = require('node:assert');

const ITEMS = [
  { type: 'epic', externalKey: 'r1:accounts', title: 'Accounts', description: 'People can have an account.', priority: 'must' },
  {
    type: 'story', externalKey: 'r1:sign-up', parentKey: 'r1:accounts', title: 'Sign up: with email', description: 'As a visitor, I want an account so that I can book.',
    acceptanceCriteria: ['Given a new email, when I sign up, then I am signed in.', 'Given a used email, when I sign up, then I see "Already registered".'],
    outOfScope: 'Social sign-in', priority: 'must', size: 'S', requirementIds: ['AUTH-01'], dependsOn: [],
  },
  {
    type: 'story', externalKey: 'r1:sign-in', parentKey: 'r1:accounts', title: 'Sign in', description: 'As a member, I want to sign in.',
    acceptanceCriteria: ['Given an account, when I sign in, then I see my bookings.'], priority: 'should', size: 'M', requirementIds: ['AUTH-02'], dependsOn: ['r1:sign-up'],
  },
];

function trackerContract(name, open) {
  const setup = async () => {
    const tracker = await open();
    return { tracker, keys: await tracker.create(ITEMS) };
  };
  const byKey = async (tracker, key) => (await tracker.list()).find((i) => i.key === key);

  test(`${name}: items come back as they were created`, async () => {
    const { tracker, keys } = await setup();
    const epic = await byKey(tracker, keys['r1:accounts']);
    const up = await byKey(tracker, keys['r1:sign-up']);
    const signIn = await byKey(tracker, keys['r1:sign-in']);
    assert.deepStrictEqual([epic.type, epic.title], ['epic', 'Accounts']);
    for (const k of ['type', 'externalKey', 'title', 'description', 'acceptanceCriteria', 'outOfScope', 'priority', 'size', 'requirementIds']) assert.deepStrictEqual(up[k], ITEMS[1][k], k);
    assert.deepStrictEqual([up.parentKey, up.statusCategory, up.labels], [epic.key, 'todo', []]);
    assert.deepStrictEqual(signIn.dependsOn, [up.key]);
    assert.ok(up.url && up.rev);
  });

  test(`${name}: creating the same items again creates nothing`, async () => {
    const { tracker, keys } = await setup();
    assert.deepStrictEqual(await tracker.create(ITEMS), keys);
    assert.strictEqual((await tracker.list()).length, 3);
  });

  test(`${name}: status and labels change, the rest stays`, async () => {
    const { tracker, keys } = await setup();
    const before = await byKey(tracker, keys['r1:sign-up']);
    await tracker.update(before.key, { statusCategory: 'in_progress', labels: ['kete:working'] }, before.rev);
    const after = await byKey(tracker, before.key);
    assert.deepStrictEqual([after.statusCategory, after.labels], ['in_progress', ['kete:working']]);
    assert.notStrictEqual(after.rev, before.rev);
    assert.deepStrictEqual({ ...after, statusCategory: 0, labels: 0, rev: 0 }, { ...before, statusCategory: 0, labels: 0, rev: 0 });
  });

  test(`${name}: an update based on an old revision is refused`, async () => {
    const { tracker, keys } = await setup();
    const old = await byKey(tracker, keys['r1:sign-up']);
    await tracker.update(old.key, { statusCategory: 'in_progress' }, old.rev);
    await assert.rejects(async () => tracker.update(old.key, { statusCategory: 'todo' }, old.rev), { code: 'CONFLICT' });
  });

  test(`${name}: a comment with the same id is posted once`, async () => {
    const { tracker, keys } = await setup();
    const key = keys['r1:sign-up'];
    await tracker.comment(key, 'Which SMS provider?', 'r1:q1');
    await tracker.comment(key, 'Which SMS provider?', 'r1:q1');
    await tracker.comment(key, 'And which country?', 'r1:q2');
    assert.strictEqual((await tracker.comments(key)).length, 2);
  });
}

module.exports = { trackerContract, ITEMS };
