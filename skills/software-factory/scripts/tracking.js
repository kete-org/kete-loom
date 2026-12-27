'use strict';

// Keeps the run and the tracker in step. The tracker owns what a story says and whether it is still wanted; the
// engine owns how far it is. Both directions compare and write only differences, so a run that was cut off
// catches up the next time.

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { ACTIVE, FINISHED, Refused } = require('./state');

const SIBLING = path.join(__dirname, '..', '..', 'work-item-tracking', 'scripts');
const OURS = /^kete:(working|needs-info|blocked|integrated)$/;
const CLOSED = ['done', 'cancelled'];

function openTracker(where, config) {
  const { kind } = config.tracker;
  if (!['markdown', 'kete'].includes(kind)) throw new Refused(`the ${kind} tracker is not available yet; use markdown`);
  if (!fs.existsSync(SIBLING)) throw new Refused('the tracker needs the work-item-tracking skill (npx @ketecode/loom install --skill work-item-tracking)');
  return require(path.join(SIBLING, 'markdown.js')).openMarkdown(where.main);
}

// A work item as the engine's story.
function toStory(item, built = new Set()) {
  const { problems, specOf } = require(path.join(SIBLING, 'work-item.js'));
  const why = problems(item);
  return {
    id: item.key, key: item.key, title: item.title, epic: item.parentKey, priority: item.priority, size: item.size, requirements: item.requirementIds,
    dependsOn: item.dependsOn.filter((d) => !built.has(d)), spec: specOf(item), state: why.length ? 'needs_info' : 'ready', reason: why.length ? why.join('; ') : null,
  };
}

// Work a person finished outside this run. A story that depends on it has nothing to wait for.
const builtBefore = (items, s) => new Set(items.filter((i) => i.statusCategory === 'done' && !(s && Object.hasOwn(s.stories, i.key))).map((i) => i.key));
const wanted = (items, s) => items.filter((i) => i.type === 'story' && !CLOSED.includes(i.statusCategory)).map((i) => toStory(i, builtBefore(items, s)));

// The events that bring a person's changes in the tracker into the run. Their change wins over work in progress.
function pull(s, items) {
  const events = [];
  const report = { closed: [], changed: [], late: [], added: [] };
  const byKey = new Map(items.map((i) => [i.key, i]));
  const park = (id, reason) => events.push({ type: 'moved', by: 'person', how: 'tracker', story: id, to: 'parked', reason });
  const update = [];
  for (const story of Object.values(s.stories).filter((x) => x.key)) {
    const item = byKey.get(story.key);
    // People cancel stories; they do not vanish. A branch without the backlog would otherwise park everything.
    if (!item) throw new Refused(`${story.key} is missing from the tracker; bring it back, or set it to cancelled`);
    if (CLOSED.includes(item.statusCategory)) {
      if (FINISHED.includes(story.state) || story.state === 'parked') continue;
      park(story.id, `${item.statusCategory} in the tracker by a person`);
      report.closed.push(story.id);
      continue;
    }
    if (['ready', 'needs_info'].includes(story.state) && item.statusCategory !== 'todo' && !item.labels.some((l) => OURS.test(l))) {
      park(story.id, `a person set it to ${item.statusCategory} in the tracker; answer when the factory should take it`);
      report.closed.push(story.id);
      continue;
    }
    const now = toStory(item, builtBefore(items, s));
    if (now.spec === story.spec && now.priority === story.priority && now.size === story.size && JSON.stringify(now.dependsOn) === JSON.stringify(story.dependsOn)) continue;
    if (FINISHED.includes(story.state)) {
      report.late.push(story.id);
      continue;
    }
    if (ACTIVE.includes(story.state)) park(story.id, 'the story changed in the tracker while it was being built');
    update.push(now);
    report.changed.push(story.id);
  }
  if (update.length) events.push({ type: 'imported', by: 'engine', stories: update });
  report.added = wanted(items, s).filter((x) => !Object.hasOwn(s.stories, x.id)).map((x) => x.id);
  return { events, report };
}

// The status and label an item should have.
function look(story, item) {
  if (story.state === 'integrated') return ['in_review', 'kete:integrated'];
  if (story.state === 'reviewing') return ['in_review', 'kete:working'];
  if (ACTIVE.includes(story.state)) return ['in_progress', 'kete:working'];
  if (story.state === 'needs_info') return ['todo', 'kete:needs-info'];
  // A person may have started a parked story themselves; only take back a status the factory set.
  if (story.state === 'parked') return [item.labels.includes('kete:working') ? 'todo' : item.statusCategory, 'kete:blocked'];
  return ['todo', null];
}

// Shows the run in the tracker. Only a person sets an item to done.
async function push(tracker, load) {
  for (let tries = 0; ; tries++) {
    try {
      return await show(tracker, load());
    } catch (e) {
      // Someone changed an item between reading and writing it. Look again.
      if (e.code !== 'CONFLICT' || tries >= 4) throw e;
    }
  }
}

async function show(tracker, s) {
  const items = new Map((await tracker.list()).map((i) => [i.key, i]));
  for (const story of Object.values(s.stories)) {
    const item = story.key && items.get(story.key);
    if (!item || CLOSED.includes(item.statusCategory) || story.state === 'released') continue;
    const [statusCategory, label] = look(story, item);
    const labels = [...item.labels.filter((l) => !OURS.test(l)), ...(label ? [label] : [])];
    if (item.statusCategory !== statusCategory || item.labels.join() !== labels.join()) await tracker.update(item.key, { statusCategory, labels }, item.rev);
    if (['parked', 'needs_info'].includes(story.state) && story.reason) {
      const id = `${s.run}:${story.id}:${story.attempt}:${crypto.createHash('sha256').update(story.reason).digest('hex').slice(0, 8)}`;
      await tracker.comment(item.key, `This story needs a person:\n\n${story.reason}\n\n— Kete (agent)`, id);
    }
  }
  await tracker.refresh();
}

module.exports = { SIBLING, openTracker, wanted, pull, push };
