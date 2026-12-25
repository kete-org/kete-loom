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

module.exports = { STATUSES, PRIORITIES, problems, specOf };
