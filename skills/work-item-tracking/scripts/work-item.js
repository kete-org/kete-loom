'use strict';

// The neutral work item every tracker adapter speaks, and the definition of ready.

const crypto = require('crypto');

const STATUSES = ['todo', 'in_progress', 'in_review', 'done', 'cancelled'];
const PRIORITIES = ['must', 'should', 'could'];

// What keeps a story from being built. An empty list means it is ready.
function problems(item) {
  const out = [];
  const criteria = item.acceptanceCriteria || [];
  if (!criteria.length) out.push('no acceptance criteria');
  criteria.forEach((c, i) => {
    if (!/\bgiven\b[\s\S]*\bwhen\b[\s\S]*\bthen\b/i.test(c)) out.push(`criterion ${i + 1} is not in the form Given, when, then`);
  });
  if (!PRIORITIES.includes(item.priority)) out.push(`priority must be ${PRIORITIES.join(', ')}`);
  if (!['S', 'M'].includes(item.size)) out.push(`size is ${item.size || 'missing'}; split anything larger than M`);
  return out;
}

// Changes when what has to be built changes. Status, labels and comments are not part of it.
function specOf(item) {
  const { title, description, acceptanceCriteria, outOfScope, requirementIds } = item;
  return crypto.createHash('sha256').update(JSON.stringify([title, description, acceptanceCriteria, outOfScope, requirementIds])).digest('hex').slice(0, 16);
}

const oneLine = (s) => String(s || '').replace(/\s*[\r\n]+\s*/g, ' ').trim();
const criteriaOf = (text) => text.split(/^[-*] +/m).map((c) => oneLine(c).replace(/^AC\d+: */, '')).filter(Boolean);

// The words of an item as one text, the same in every tracker, and back.
function bodyOf(w, { criteria = true } = {}) {
  const body = [(w.description || '').trim()];
  if (criteria && w.type === 'story') body.push(`## Acceptance criteria\n\n${(w.acceptanceCriteria || []).map((c, i) => `- AC${i + 1}: ${oneLine(c)}`).join('\n')}`);
  if (w.outOfScope) body.push(`## Out of scope\n\n${w.outOfScope.trim()}`);
  return body.join('\n\n').trim();
}
function readBody(text) {
  const [intro, ...sections] = text.split(/^## +/m);
  const section = (name) => {
    const hit = sections.find((s) => s.toLowerCase().startsWith(name));
    return hit ? hit.slice(hit.indexOf('\n') + 1).trim() : '';
  };
  return { description: intro.trim(), acceptanceCriteria: criteriaOf(section('acceptance criteria')), outOfScope: section('out of scope') };
}

module.exports = { STATUSES, PRIORITIES, problems, specOf, oneLine, criteriaOf, bodyOf, readBody };
