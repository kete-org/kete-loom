'use strict';

// Compares the requirements table (.planning/REQUIREMENTS.md, the project-roadmap format) with the stories.

const NEEDED = ['must', 'should'];
const OUT = ['dropped', 'deferred'];
const SOURCES = ['from brief', 'from answer', 'assumed'];
const cells = (line) => line.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|'));

// Rows of every table that has an ID and a Priority column. Other tables, such as the dropped list, are skipped.
function requirements(text) {
  const out = [];
  let head = null;
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim().startsWith('|')) {
      head = null;
      continue;
    }
    const row = cells(line);
    if (!head) {
      head = row.map((c) => c.toLowerCase());
      continue;
    }
    if (row.every((c) => /^:?-+:?$/.test(c)) || !head.includes('id') || !head.includes('priority')) continue;
    out.push(Object.fromEntries(head.map((h, i) => [h, row[i] || ''])));
  }
  return out;
}

function coverage(text, items) {
  const all = requirements(text).filter((r) => r.id && !OUT.includes((r.status || '').toLowerCase()));
  if (!all.length) throw new Error('no requirements table with ID and Priority columns');
  const problems = [];
  const stories = items.filter((i) => i.type === 'story' && i.statusCategory !== 'cancelled');
  const ids = new Set();
  let covered = 0;
  for (const r of all) {
    if (ids.has(r.id)) problems.push(`${r.id} is used twice`);
    ids.add(r.id);
    if (r.source !== undefined && !SOURCES.includes(r.source.toLowerCase())) problems.push(`${r.id} has no source; write ${SOURCES.join(', ')}`);
    if (![...NEEDED, 'could', 'later'].includes(r.priority)) problems.push(`${r.id}: priority must be must, should, could or later`);
    if (!NEEDED.includes(r.priority)) continue;
    const by = stories.filter((s) => s.requirementIds.includes(r.id));
    if (!by.length) problems.push(`${r.id} (${r.priority}) has no story`);
    // Only must stories are certain to be built, so a must cannot hang on anything less.
    else if (r.priority === 'must' && !by.some((s) => s.priority === 'must')) problems.push(`${r.id} is a must, but only stories of a lower priority build it: ${by.map((s) => s.key).join(', ')}`);
    else covered += 1;
  }
  for (const s of stories) {
    if (!s.requirementIds.length) problems.push(`${s.key} names no requirement; add one, or leave the story out`);
    for (const id of s.requirementIds.filter((x) => !ids.has(x))) problems.push(`${s.key} names ${id}, which is not an open requirement`);
  }
  return { requirements: all.length, needed: all.filter((r) => NEEDED.includes(r.priority)).length, covered, assumed: all.filter((r) => (r.source || '').toLowerCase() === 'assumed').map((r) => r.id), problems };
}

// Stories that wait for each other, as "A -> B -> A".
function cycles(items) {
  const byKey = new Map(items.map((i) => [i.key, i]));
  const seen = new Map();
  const found = [];
  const visit = (key, trail) => {
    if (seen.get(key) === 'open') found.push([...trail.slice(trail.indexOf(key)), key].join(' -> '));
    if (seen.has(key) || !byKey.has(key)) return;
    seen.set(key, 'open');
    for (const d of byKey.get(key).dependsOn) visit(d, [...trail, key]);
    seen.set(key, 'done');
  };
  for (const i of items) visit(i.key, []);
  return found;
}

module.exports = { coverage, cycles };
