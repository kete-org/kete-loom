'use strict';

// What the cloud trackers have no common field for travels as labels (tags in Azure Boards). A person can set
// them too: `kete` hands an item to the factory, `size:S` and `priority:must` make a story ready.

const SCOPE = 'kete';
const REVIEW = 'kete-in-review';
const HIDDEN = /^(?:kete$|kete-in-review$|kete-id:|priority:|size:|req:)/;

const value = (labels, prefix) => (labels.find((l) => l.startsWith(prefix)) || '').slice(prefix.length);
const safe = (s) => {
  if (/[\s,;]/.test(s)) throw new Error(`"${s}" goes into a label and may have no spaces, commas or semicolons`);
  return s;
};
const make = (w) => [SCOPE, `kete-id:${w.externalKey}`, w.priority && `priority:${w.priority}`, w.size && `size:${w.size}`, ...(w.requirementIds || []).map((r) => `req:${r}`)].filter(Boolean).map(safe);
const read = (labels) => ({
  externalKey: value(labels, 'kete-id:') || null, priority: value(labels, 'priority:'), size: value(labels, 'size:'),
  requirementIds: labels.filter((l) => l.startsWith('req:')).map((l) => l.slice(4)), labels: labels.filter((l) => !HIDDEN.test(l)),
});
// The labels to store after a change. `review` marks a project whose workflow has no state for a review.
const change = (old, visible, review) => [...old.filter((l) => HIDDEN.test(l) && l !== REVIEW), ...(review ? [REVIEW] : []), ...(visible || old.filter((l) => !HIDDEN.test(l)))];

// Checks the wanted items against what is there, in the order given. `add` makes one and returns its key.
async function createAll(wanted, all, add) {
  const keys = {};
  const known = new Map(all.map((i) => [i.key, i]));
  const external = Object.fromEntries(all.filter((i) => i.externalKey).map((i) => [i.externalKey, i.key]));
  const planned = new Set(wanted.map((w) => w.externalKey));
  for (const w of wanted) {
    if (!['epic', 'story'].includes(w.type)) throw new Error(`"${w.title}": type must be epic or story`);
    if (!w.externalKey) throw new Error(`"${w.title}": externalKey is needed, so running this again creates nothing twice`);
    make(w);
    for (const ref of [...(w.type === 'story' ? [w.parentKey] : []), ...(w.dependsOn || [])]) if (!planned.has(ref) && !external[ref] && !known.has(ref)) throw new Error(`"${w.title}" points at ${ref}, which does not exist`);
  }
  const resolve = (ref) => keys[ref] || external[ref] || ref;
  for (const w of [...wanted.filter((x) => x.type === 'epic'), ...wanted.filter((x) => x.type === 'story')]) keys[w.externalKey] = external[w.externalKey] || (await add(w, resolve));
  return { keys, resolve };
}

module.exports = { SCOPE, REVIEW, make, read, change, createAll };
