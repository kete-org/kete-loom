'use strict';

// Jira Cloud, REST v3. Issue types, transitions and link types are looked up, because they differ per project.
// Sign-in: JIRA_SITE, JIRA_EMAIL and JIRA_API_TOKEN from the environment.

const { STATUSES, oneLine, bodyOf, readBody } = require('./work-item');
const { client, need, name, basic } = require('./rest');
const { toAdf, fromAdf } = require('./text');
const Labels = require('./labels');

const FIELDS = ['summary', 'description', 'issuetype', 'status', 'labels', 'parent', 'priority', 'issuelinks', 'updated', 'resolution'];
const GAVE_UP = /cancel|won.?t|reject|declin|abandon|duplicate|obsolete/i;
const REVIEW = /review/i;
const PRIORITY = { highest: 'must', high: 'must', medium: 'should', low: 'could', lowest: 'could' };
const quote = (s) => `"${s.replace(/["\\]/g, '\\$&')}"`;
const refOf = (id) => `kete:${id}`;

function openJira({ project, area }, { env = process.env, sleep } = {}) {
  if (!/^[A-Z][A-Z0-9_]+$/.test(project || '')) throw new Error('tracker.project must be the Jira project key, such as "ABC"');
  const [host, email, token] = need(env, ['JIRA_SITE', 'JIRA_EMAIL', 'JIRA_API_TOKEN']);
  const site = `https://${name(host.replace(/\.atlassian\.net$/, ''), 'JIRA_SITE')}.atlassian.net`;
  const api = client({ service: 'Jira', base: `${site}/rest/api/3`, auth: basic(email, token), sleep });
  // Search lags behind writes, unless it is told which issues to look at again.
  const touched = new Set();

  function statusOf({ status, resolution, labels }) {
    const category = status.statusCategory.key;
    if (category === 'done') return GAVE_UP.test(`${status.name} ${resolution ? resolution.name : ''}`) ? 'cancelled' : 'done';
    if (category !== 'indeterminate') return 'todo';
    return REVIEW.test(status.name) || labels.includes(Labels.REVIEW) ? 'in_review' : 'in_progress';
  }
  const blockers = (f) => (f.issuelinks || []).filter((l) => l.inwardIssue && /^(?:is )?blocked by$/i.test(l.type.inward)).map((l) => l.inwardIssue.key);
  function toItem({ id, key, fields: f }) {
    const mine = Labels.read(f.labels);
    const type = f.issuetype.hierarchyLevel === 1 ? 'epic' : 'story';
    return {
      ...mine, id, key, url: `${site}/browse/${key}`, type, title: f.summary, ...readBody(fromAdf(f.description)), statusCategory: statusOf(f),
      parentKey: f.parent ? f.parent.key : null, dependsOn: type === 'story' ? blockers(f) : [], priority: mine.priority || (f.priority && PRIORITY[f.priority.name.toLowerCase()]) || '', rev: f.updated,
    };
  }

  async function list({ reconcile = true } = {}) {
    const jql = `project = ${quote(project)} AND labels = ${Labels.SCOPE}${area ? ` AND component = ${quote(area)}` : ''} ORDER BY key ASC`;
    const found = [];
    let nextPageToken;
    do {
      const page = await api('POST', '/search/jql', { jql, fields: FIELDS, maxResults: 100, ...(reconcile && touched.size ? { reconcileIssues: [...touched].slice(-50).map(Number) } : {}), ...(nextPageToken ? { nextPageToken } : {}) }, { again: true });
      found.push(...page.issues);
      nextPageToken = page.isLast ? null : page.nextPageToken;
    } while (nextPageToken);
    return found.filter((i) => i.fields.issuetype.hierarchyLevel >= 0 && i.fields.issuetype.hierarchyLevel <= 1).map(toItem);
  }

  async function issueTypes() {
    const { issueTypes: types } = await api('GET', `/issue/createmeta/${project}/issuetypes?maxResults=100`);
    const epic = types.find((t) => t.hierarchyLevel === 1);
    const level0 = types.filter((t) => t.hierarchyLevel === 0);
    const story = level0.find((t) => t.name === 'Story') || level0.find((t) => t.name === 'Task') || level0[0];
    if (!epic || !story) throw new Error(`the Jira project ${project} needs an issue type for epics and one for stories`);
    return { epic, story };
  }

  async function link(key, blocker) {
    const links = async () => (await api('GET', `/issue/${key}?fields=issuelinks`)).fields;
    if (blockers(await links()).includes(blocker)) return;
    const { issueLinkTypes } = await api('GET', '/issueLinkType');
    const type = issueLinkTypes.find((t) => /^(?:is )?blocked by$/i.test(t.inward));
    if (!type) throw new Error('Jira has no link type "is blocked by"');
    // Which side blocks is documented in two ways, so look at the result and turn the link round if it is wrong.
    for (const [inward, outward] of [[blocker, key], [key, blocker]]) {
      await api('POST', '/issueLink', { type: { name: type.name }, inwardIssue: { key: inward }, outwardIssue: { key: outward } }, { again: true });
      const now = await links();
      if (blockers(now).includes(blocker)) return;
      const wrong = now.issuelinks.find((l) => l.type.name === type.name && l.outwardIssue && l.outwardIssue.key === blocker);
      if (wrong) await api('DELETE', `/issueLink/${wrong.id}`);
    }
    throw new Error(`Jira did not record that ${key} is blocked by ${blocker}`);
  }

  async function create(wanted) {
    let types;
    const { keys, resolve } = await Labels.createAll(wanted, await list(), async (w, ref) => {
      types ||= await issueTypes();
      const { id, key } = await api('POST', '/issue', { fields: {
        project: { key: project }, issuetype: { id: types[w.type].id }, summary: oneLine(w.title), description: toAdf(bodyOf(w)), labels: Labels.make(w),
        ...(w.type === 'story' ? { parent: { key: ref(w.parentKey) } } : {}), ...(area ? { components: [{ name: area }] } : {}),
      } });
      touched.add(id);
      return key;
    });
    // Also for items that were there: a run that was cut off may not have got this far.
    for (const w of wanted) for (const d of w.dependsOn || []) await link(keys[w.externalKey], resolve(d));
    // The next program that looks does not know these ids, so wait until a plain search finds them.
    for (let tries = 0; touched.size && tries < 10; tries++) {
      const seen = new Set((await list({ reconcile: false })).map((i) => i.key));
      if (Object.values(keys).every((k) => seen.has(k))) break;
      await (sleep || ((ms) => new Promise((r) => setTimeout(r, ms))))(3000);
    }
    return keys;
  }

  async function update(key, { statusCategory, labels }, rev) {
    if (statusCategory && !STATUSES.includes(statusCategory)) throw new Error(`unknown status "${statusCategory}"`);
    const { id, fields } = await api('GET', `/issue/${encodeURIComponent(key)}?fields=${FIELDS.join(',')}`);
    touched.add(id);
    // shortcut: Jira has no conditional write, so a change made in the moment between this check and the write is not seen
    if (fields.updated !== rev) throw Object.assign(new Error(`${key} changed since it was read`), { code: 'CONFLICT' });
    let review = false;
    let missing = null;
    if (statusCategory && statusOf(fields) !== statusCategory) {
      const { transitions } = await api('GET', `/issue/${key}/transitions`);
      const to = (test) => transitions.find((t) => test(t.to.statusCategory.key, t.to.name));
      const target = {
        todo: () => to((c) => c === 'new'),
        in_progress: () => to((c, n) => c === 'indeterminate' && !REVIEW.test(n)),
        in_review: () => to((c, n) => c === 'indeterminate' && REVIEW.test(n)) || to((c) => c === 'indeterminate'),
        done: () => to((c, n) => c === 'done' && !GAVE_UP.test(n)),
        cancelled: () => to((c, n) => c === 'done' && GAVE_UP.test(n)),
      }[statusCategory]();
      const stay = statusCategory.startsWith('in_') && fields.status.statusCategory.key === 'indeterminate' && (!target || REVIEW.test(target.to.name) === REVIEW.test(fields.status.name));
      // The labels still tell people where the story is.
      if (!target && !stay) missing = `the workflow of ${key} has no step from "${fields.status.name}" to ${statusCategory.replace('_', ' ')}`;
      else if (!stay) await api('POST', `/issue/${key}/transitions`, { transition: { id: target.id } });
      review = !missing && statusCategory === 'in_review' && !REVIEW.test(stay ? fields.status.name : target.to.name);
    } else review = fields.labels.includes(Labels.REVIEW);
    const next = Labels.change(fields.labels, labels, review);
    if (next.join() !== fields.labels.join()) await api('PUT', `/issue/${key}`, { fields: { labels: next } });
    if (missing) throw new Error(missing);
  }

  async function comments(key) {
    const out = [];
    for (let total = 1; out.length < total;) {
      const page = await api('GET', `/issue/${encodeURIComponent(key)}/comment?startAt=${out.length}&maxResults=100`);
      total = page.comments.length ? page.total : 0;
      out.push(...page.comments.map((c) => fromAdf(c.body)));
    }
    return out;
  }
  // The reference in the text makes a repeated comment harmless.
  async function comment(key, text, id) {
    if ((await comments(key)).some((c) => c.endsWith(refOf(id)))) return;
    await api('POST', `/issue/${key}/comment`, { body: toAdf(`${text.trim()}\n\n${refOf(id)}`) });
  }

  return { name: 'jira', remote: true, list, create, update, comment, comments, refresh: async () => {} };
}

module.exports = { openJira };
