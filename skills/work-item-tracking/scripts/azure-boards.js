'use strict';

// Azure Boards, REST 7.1. The work item types and their states come from the project's own process.
// Sign-in: AZURE_DEVOPS_ORG, and AZURE_DEVOPS_TOKEN (Entra ID) or AZURE_DEVOPS_EXT_PAT, from the environment.

const { STATUSES, oneLine, criteriaOf, bodyOf, readBody } = require('./work-item');
const { client, need, name, basic } = require('./rest');
const { toHtml, fromHtml } = require('./text');
const Labels = require('./labels');

const CRITERIA = 'Microsoft.VSTS.Common.AcceptanceCriteria';
const PARENT = 'System.LinkTypes.Hierarchy-Reverse';
const PREDECESSOR = 'System.LinkTypes.Dependency-Reverse';
const PRIORITY = { must: 1, should: 2, could: 3 };
const CATEGORY = { todo: 'Proposed', in_progress: 'InProgress', in_review: 'Resolved', done: 'Completed', cancelled: 'Removed' };
const REVIEW = /review/i;
const V = 'api-version=7.1';
const COMMENTS = 'api-version=7.1-preview.4';
const refOf = (id) => `kete:${id}`;
// A bare number cannot name a branch or a story, so work item 12 is AB-12 here (AB#12 in a commit message).
const keyOf = (id) => `AB-${id}`;
const idOf = (key) => {
  const m = /^AB-(\d+)$/.exec(key);
  if (!m) throw new Error(`"${key}" is not a work item; use AB-<number>`);
  return m[1];
};
const tags = (s) => String(s || '').split(';').map((t) => t.trim()).filter(Boolean);

function azureClient({ project, env, sleep }) {
  if (!project || /[\\/?#%:*"<>|]/.test(project) || /^\.+$/.test(project)) throw new Error('the Azure DevOps project name is missing or not valid');
  const [org] = need(env, ['AZURE_DEVOPS_ORG']);
  const auth = env.AZURE_DEVOPS_TOKEN ? `Bearer ${need(env, ['AZURE_DEVOPS_TOKEN'])[0]}` : basic('', need(env, ['AZURE_DEVOPS_EXT_PAT'])[0]);
  const base = `https://dev.azure.com/${name(org, 'AZURE_DEVOPS_ORG')}`;
  return { base, api: client({ service: 'Azure DevOps', base: `${base}/${encodeURIComponent(project)}/_apis`, auth, sleep }) };
}

function openAzureBoards({ project, area }, { env = process.env, sleep } = {}) {
  const { base, api } = azureClient({ project, env, sleep });
  const link = (key) => `${base}/_apis/wit/workItems/${idOf(key)}`;
  const field = (path, value) => ({ op: 'add', path: `/fields/${path}`, value });
  const relation = (rel, key) => ({ op: 'add', path: '/relations/-', value: { rel, url: link(key) } });
  const patch = { type: 'application/json-patch+json' };

  let process_;
  // The project's own names for an epic and a story, and what each state means.
  const process = () => (process_ ||= (async () => {
    const { value } = await api('GET', `/wit/workitemtypecategories?${V}`);
    const ofCategory = (ref) => value.find((c) => c.referenceName === ref);
    const epic = ofCategory('Microsoft.EpicCategory');
    const story = ofCategory('Microsoft.RequirementCategory');
    if (!epic || !story) throw new Error(`the process of ${project} has no epics or no backlog items`);
    const names = { epic: epic.workItemTypes.map((t) => t.name), story: story.workItemTypes.map((t) => t.name) };
    const states = {};
    for (const type of [...names.epic, ...names.story]) states[type] = (await api('GET', `/wit/workitemtypes/${encodeURIComponent(type)}/states?${V}`)).value;
    return { names, states, make: { epic: epic.defaultWorkItemType.name, story: story.defaultWorkItemType.name } };
  })());

  function statusOf(states, state, all) {
    const { category } = states.find((s) => s.name === state) || {};
    if (category === 'InProgress') return REVIEW.test(state) || all.includes(Labels.REVIEW) ? 'in_review' : 'in_progress';
    return Object.keys(CATEGORY).find((k) => CATEGORY[k] === category) || 'todo';
  }
  const related = (w, rel) => (w.relations || []).filter((r) => r.rel === rel).map((r) => keyOf(r.url.split('/').pop()));
  function toItem(w, { names, states }) {
    const f = w.fields;
    const all = tags(f['System.Tags']);
    const mine = Labels.read(all);
    const body = readBody(fromHtml(f['System.Description']));
    const criteria = criteriaOf(fromHtml(f[CRITERIA]));
    const native = f['Microsoft.VSTS.Common.Priority'];
    return {
      ...mine, key: keyOf(w.id), url: `${base}/_workitems/edit/${w.id}`, type: names.epic.includes(f['System.WorkItemType']) ? 'epic' : 'story', title: f['System.Title'],
      ...body, acceptanceCriteria: criteria.length ? criteria : body.acceptanceCriteria, statusCategory: statusOf(states[f['System.WorkItemType']], f['System.State'], all),
      parentKey: related(w, PARENT)[0] || null, dependsOn: related(w, PREDECESSOR), priority: mine.priority || (native ? ['must', 'should', 'could', 'could'][native - 1] : ''), rev: String(w.rev),
    };
  }

  async function list() {
    const p = await process();
    const q = (s) => `'${s.replace(/'/g, "''")}'`;
    const query = `SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project AND [System.Tags] CONTAINS ${q(Labels.SCOPE)} AND [System.WorkItemType] IN (${[...p.names.epic, ...p.names.story].map(q).join(', ')})${area ? ` AND [System.AreaPath] UNDER ${q(area)}` : ''} ORDER BY [System.Id]`;
    const ids = (await api('POST', `/wit/wiql?${V}`, { query }, { again: true })).workItems.map((w) => w.id);
    const out = [];
    for (let i = 0; i < ids.length; i += 200) out.push(...(await api('POST', `/wit/workitemsbatch?${V}`, { ids: ids.slice(i, i + 200), $expand: 'Relations' }, { again: true })).value);
    return out.filter((w) => tags(w.fields['System.Tags']).includes(Labels.SCOPE)).map((w) => toItem(w, p));
  }

  async function create(wanted) {
    const p = await process();
    const hasCriteria = (await api('GET', `/wit/workitemtypes/${encodeURIComponent(p.make.story)}/fields?${V}`)).value.some((f) => f.referenceName === CRITERIA);
    const { keys, resolve } = await Labels.createAll(wanted, await list(), async (w, ref) => {
      const own = w.type === 'story' && hasCriteria;
      const made = await api('POST', `/wit/workitems/$${encodeURIComponent(p.make[w.type])}?${V}`, [
        field('System.Title', oneLine(w.title)), field('System.Description', toHtml(bodyOf(w, { criteria: !own }))), field('System.Tags', Labels.make(w).join('; ')),
        ...(own ? [field(CRITERIA, toHtml((w.acceptanceCriteria || []).map((c, i) => `- AC${i + 1}: ${oneLine(c)}`).join('\n')))] : []),
        ...(PRIORITY[w.priority] ? [field('Microsoft.VSTS.Common.Priority', PRIORITY[w.priority])] : []), ...(area ? [field('System.AreaPath', area)] : []),
        ...(w.type === 'story' ? [relation(PARENT, ref(w.parentKey))] : []),
      ], patch);
      return keyOf(made.id);
    });
    // Also for items that were there: a run that was cut off may not have got this far.
    for (const w of wanted.filter((x) => (x.dependsOn || []).length)) {
      const key = keys[w.externalKey];
      const now = await api('GET', `/wit/workitems/${idOf(key)}?$expand=Relations&${V}`);
      const add = w.dependsOn.map(resolve).filter((d) => !related(now, PREDECESSOR).includes(d));
      if (add.length) await api('PATCH', `/wit/workitems/${idOf(key)}?${V}`, [{ op: 'test', path: '/rev', value: now.rev }, ...add.map((d) => relation(PREDECESSOR, d))], patch);
    }
    return keys;
  }

  async function update(key, { statusCategory, labels }, rev) {
    if (statusCategory && !STATUSES.includes(statusCategory)) throw new Error(`unknown status "${statusCategory}"`);
    const { states } = await process();
    const { fields: f, rev: now } = await api('GET', `/wit/workitems/${idOf(key)}?${V}`);
    if (String(now) !== rev) throw Object.assign(new Error(`${key} changed since it was read`), { code: 'CONFLICT' });
    const known = states[f['System.WorkItemType']];
    const old = tags(f['System.Tags']);
    let state = f['System.State'];
    let missing = null;
    let review = old.includes(Labels.REVIEW);
    if (statusCategory && statusOf(known, state, old) !== statusCategory) {
      const find = (category, test = () => true) => known.find((s) => s.category === category && test(s.name));
      const target = statusCategory === 'in_review' ? find('Resolved') || find('InProgress', (n) => REVIEW.test(n)) || find('InProgress') : find(CATEGORY[statusCategory], (n) => statusCategory !== 'in_progress' || !REVIEW.test(n));
      // The tags still tell people where the story is.
      if (!target) missing = `the ${f['System.WorkItemType']} type has no state for ${statusCategory.replace('_', ' ')}`;
      else state = target.name;
      review = Boolean(target) && statusCategory === 'in_review' && target.category === 'InProgress' && !REVIEW.test(state);
    }
    const next = Labels.change(old, labels, review);
    const changes = [...(state === f['System.State'] ? [] : [field('System.State', state)]), ...(next.join() === old.join() ? [] : [{ ...field('System.Tags', next.join('; ')), op: 'replace' }])];
    // The first line makes Azure refuse the change if someone was faster.
    if (changes.length) await api('PATCH', `/wit/workitems/${idOf(key)}?${V}`, [{ op: 'test', path: '/rev', value: now }, ...changes], patch);
    if (missing) throw new Error(missing);
  }

  async function comments(key) {
    const out = [];
    let token = '';
    do {
      const page = await api('GET', `/wit/workItems/${idOf(key)}/comments?$top=200${token && `&continuationToken=${encodeURIComponent(token)}`}&${COMMENTS}`);
      out.push(...page.comments.map((c) => fromHtml(c.text)));
      token = page.continuationToken || '';
    } while (token);
    return out;
  }
  // The reference in the text makes a repeated comment harmless.
  async function comment(key, text, id) {
    if ((await comments(key)).some((c) => c.endsWith(refOf(id)))) return;
    await api('POST', `/wit/workItems/${idOf(key)}/comments?${COMMENTS}`, { text: toHtml(`${text.trim()}\n\n${refOf(id)}`) });
  }

  return { name: 'azure-boards', remote: true, list, create, update, comment, comments, refresh: async () => {} };
}

module.exports = { azureClient, openAzureBoards };
