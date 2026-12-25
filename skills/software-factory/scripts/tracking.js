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
function toStory(item) {
  const { problems, specOf } = require(path.join(SIBLING, 'work-item.js'));
  const why = problems(item);
  return {
    id: item.key, key: item.key, title: item.title, epic: item.parentKey, priority: item.priority, size: item.size, requirements: item.requirementIds,
    dependsOn: item.dependsOn, spec: specOf(item), state: why.length ? 'needs_info' : 'ready', reason: why.length ? why.join('; ') : null,
  };
}

const wanted = (items) => items.filter((i) => i.type === 'story' && !CLOSED.includes(i.statusCategory)).map(toStory);

// The events that bring a person's changes in the tracker into the run. Their change wins over work in progress.
function pull(s, items) {
  const events = [];
  const report = { closed: [], changed: [], late: [], added: [] };
  const byKey = new Map(items.map((i) => [i.key, i]));
  const park = (id, reason) => events.push({ type: 'moved', by: 'person', how: 'tracker', story: id, to: 'parked', reason });
  const update = [];
  for (const story of Object.values(s.stories).filter((x) => x.key)) {
    const item = byKey.get(story.key);
    if (!item || CLOSED.includes(item.statusCategory)) {
      if (FINISHED.includes(story.state) || story.state === 'parked') continue;
      park(story.id, `${item ? item.statusCategory : 'removed'} in the tracker by a person`);
      report.closed.push(story.id);
      continue;
    }
    const now = toStory(item);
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
  report.added = wanted(items).filter((x) => !Object.hasOwn(s.stories, x.id)).map((x) => x.id);
  return { events, report };
}

function look(story) {
  if (story.state === 'integrated') return ['in_review', 'kete:integrated'];
  if (story.state === 'reviewing') return ['in_review', 'kete:working'];
  if (ACTIVE.includes(story.state)) return ['in_progress', 'kete:working'];
  if (story.state === 'needs_info') return ['todo', 'kete:needs-info'];
  if (story.state === 'parked') return ['todo', 'kete:blocked'];
  return ['todo', null];
}

// Shows the run in the tracker. Only a person sets an item to done.
async function push(tracker, s) {
  const items = new Map((await tracker.list()).map((i) => [i.key, i]));
  for (const story of Object.values(s.stories)) {
    const item = story.key && items.get(story.key);
    if (!item || CLOSED.includes(item.statusCategory) || story.state === 'released') continue;
    const [statusCategory, label] = look(story);
    const labels = [...item.labels.filter((l) => !OURS.test(l)), ...(label ? [label] : [])];
    if (item.statusCategory !== statusCategory || item.labels.join() !== labels.join()) await tracker.update(item.key, { statusCategory, labels }, item.rev);
    if (['parked', 'needs_info'].includes(story.state) && story.reason) {
      const id = `${s.run}:${story.id}:${story.attempt}:${crypto.createHash('sha256').update(story.reason).digest('hex').slice(0, 8)}`;
      await tracker.comment(item.key, `This story needs a person:\n\n${story.reason}\n\n— Kete (agent)`, id);
    }
  }
  await tracker.refresh();
}

module.exports = { openTracker, wanted, pull, push };
