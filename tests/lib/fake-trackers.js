'use strict';

// Jira Cloud, Azure DevOps and Confluence in memory: only what the adapters use, and strict about it, so a wrong path
// or field fails. `install` puts them behind the global fetch; `serve` starts them for a child process, which reaches
// them by loading this file first (NODE_OPTIONS=--require).

const http = require('http');

const ENV = { JIRA_SITE: 'contoso', JIRA_EMAIL: 'bot@example.com', JIRA_API_TOKEN: 'test-only', AZURE_DEVOPS_ORG: 'contoso', AZURE_DEVOPS_EXT_PAT: 'test-only' };
const answer = (status, body, headers = {}) => ({ status, body: body === undefined ? '' : JSON.stringify(body), headers });
const need = (ok, why) => {
  if (!ok) throw Object.assign(new Error(why), { status: 400 });
};

function fakeJira({ statuses = [['To Do', 'new'], ['In Progress', 'indeterminate'], ['In Review', 'indeterminate'], ['Done', 'done'], ['Cancelled', 'done']], swapLinks = false } = {}) {
  const issues = [];
  const links = [];
  let clock = 0;
  const TYPES = [{ id: '1', name: 'Epic', hierarchyLevel: 1 }, { id: '2', name: 'Story', hierarchyLevel: 0 }, { id: '3', name: 'Sub-task', hierarchyLevel: -1 }];
  const status = (n) => ({ id: String(n), name: statuses[n][0], statusCategory: { key: statuses[n][1] } });
  const touch = (i) => (i.fields.updated = `2026-01-01T00:00:00.${String(++clock).padStart(3, '0')}+0000`);
  const find = (key) => issues.find((i) => i.key === key);
  const type = { id: '9', name: 'Blocks', inward: 'is blocked by', outward: 'blocks' };
  const show = (i) => ({ ...i, fields: { ...i.fields, issuelinks: links.flatMap((l) => (l.from === i.key ? [{ id: l.id, type, outwardIssue: { key: l.to } }] : l.to === i.key ? [{ id: l.id, type, inwardIssue: { key: l.from } }] : [])) } });
  const routes = [
    ['POST', /^\/search\/jql$/, (_, b) => {
      need(/^project = "ABC" AND labels = kete ORDER BY key ASC$/.test(b.jql), `jql: ${b.jql}`);
      const all = issues.filter((i) => i.fields.labels.includes('kete'));
      const from = Number(b.nextPageToken || 0);
      // Small pages, so paging is always tested.
      return { issues: all.slice(from, from + 2).map(show), isLast: from + 2 >= all.length, ...(from + 2 < all.length ? { nextPageToken: String(from + 2) } : {}) };
    }],
    ['GET', /^\/issue\/createmeta\/ABC\/issuetypes$/, () => ({ issueTypes: TYPES, total: 3 })],
    ['GET', /^\/issueLinkType$/, () => ({ issueLinkTypes: [{ id: '8', name: 'Relates', inward: 'relates to', outward: 'relates to' }, type] })],
    ['POST', /^\/issueLink$/, (_, b) => {
      const [from, to] = swapLinks ? [b.outwardIssue.key, b.inwardIssue.key] : [b.inwardIssue.key, b.outwardIssue.key];
      need(find(from) && find(to), 'no such issue');
      links.push({ id: String(links.length + 1), from, to });
    }],
    ['DELETE', /^\/issueLink\/(\d+)$/, ([id]) => void links.splice(links.findIndex((l) => l.id === id), 1)],
    ['POST', /^\/issue$/, (_, { fields: f }) => {
      need(f.project.key === 'ABC' && f.summary && f.description.type === 'doc' && f.labels.every((l) => !/\s/.test(l)), 'fields');
      const n = issues.length + 1;
      const i = { id: String(1000 + n), key: `ABC-${n}`, fields: { ...f, issuetype: TYPES.find((t) => t.id === f.issuetype.id), status: status(0), priority: { name: 'Medium' }, resolution: null }, comments: [] };
      if (f.parent) need(find(f.parent.key).fields.issuetype.hierarchyLevel === 1, 'parent');
      issues.push(i);
      touch(i);
      return { id: i.id, key: i.key };
    }],
    ['GET', /^\/issue\/([A-Z]+-\d+)$/, ([k]) => show(find(k))],
    ['PUT', /^\/issue\/([A-Z]+-\d+)$/, ([k], b) => {
      Object.assign(find(k).fields, b.fields);
      touch(find(k));
    }],
    ['GET', /^\/issue\/([A-Z]+-\d+)\/transitions$/, () => ({ transitions: statuses.map((_, n) => ({ id: String(n + 11), name: `Go ${n}`, to: status(n) })) })],
    ['POST', /^\/issue\/([A-Z]+-\d+)\/transitions$/, ([k], b) => {
      find(k).fields.status = status(Number(b.transition.id) - 11);
      touch(find(k));
    }],
    ['GET', /^\/issue\/([A-Z]+-\d+)\/comment$/, ([k], _, q) => ({ comments: find(k).comments.slice(Number(q.get('startAt')), Number(q.get('startAt')) + 1), total: find(k).comments.length })],
    ['POST', /^\/issue\/([A-Z]+-\d+)\/comment$/, ([k], b) => {
      need(b.body.type === 'doc', 'body');
      find(k).comments.push({ id: '1', body: b.body });
      touch(find(k));
    }],
  ];
  return { issues, find, set: (key, name) => { find(key).fields.status = status(statuses.findIndex(([n]) => n === name)); touch(find(key)); }, base: 'https://contoso.atlassian.net/rest/api/3', routes };
}

function fakeAzure({ story = 'User Story', states = [['New', 'Proposed'], ['Active', 'InProgress'], ['Resolved', 'Resolved'], ['Closed', 'Completed'], ['Removed', 'Removed']], criteria = true } = {}) {
  const items = [];
  const pages = {};
  const find = (id) => items.find((i) => i.id === Number(String(id).replace('AB-', '')));
  const type = (names, ref) => ({ name: ref, referenceName: ref, defaultWorkItemType: { name: names[0] }, workItemTypes: names.map((name) => ({ name })) });
  function patch(i, ops) {
    for (const { op, path, value } of ops) {
      if (op === 'test') {
        if (value !== i.rev) throw Object.assign(new Error('rev'), { status: 412 });
      } else if (path === '/relations/-') {
        need(/^https:\/\/dev\.azure\.com\/contoso\/_apis\/wit\/workItems\/\d+$/.test(value.url) && find(value.url.split('/').pop()), 'relation');
        i.relations.push(value);
      } else {
        const f = path.replace('/fields/', '');
        if (f === 'System.State') need(states.some(([n]) => n === value), 'state');
        // Azure keeps tags in its own order.
        i.fields[f] = f === 'System.Tags' ? value.split('; ').sort().join('; ') : value;
      }
    }
    i.rev += 1;
    return i;
  }
  const v = (q, want = '7.1') => need(q.get('api-version') === want, 'api-version');
  const routes = [
    ['GET', /^\/wit\/workitemtypecategories$/, (_, b, q) => (v(q), { value: [type(['Epic'], 'Microsoft.EpicCategory'), type([story], 'Microsoft.RequirementCategory'), type(['Bug'], 'Microsoft.BugCategory')] })],
    ['GET', /^\/wit\/workitemtypes\/([^/]+)\/states$/, () => ({ value: states.map(([name, category]) => ({ name, category })) })],
    ['GET', /^\/wit\/workitemtypes\/([^/]+)\/fields$/, () => ({ value: [{ referenceName: 'System.Title' }, ...(criteria ? [{ referenceName: 'Microsoft.VSTS.Common.AcceptanceCriteria' }] : [])] })],
    ['POST', /^\/wit\/wiql$/, (_, b) => {
      need(/@project AND \[System\.Tags\] CONTAINS 'kete'/.test(b.query), 'wiql');
      return { workItems: items.filter((i) => /kete/.test(i.fields['System.Tags'])).map(({ id }) => ({ id })) };
    }],
    ['POST', /^\/wit\/workitemsbatch$/, (_, b) => (need(b.ids.length <= 200 && !b.fields, 'batch'), { value: b.ids.map(find) })],
    ['POST', /^\/wit\/workitems\/\$(.+)$/, ([t], ops) => {
      const i = { id: items.length + 1, rev: 0, fields: { 'System.WorkItemType': decodeURIComponent(t), 'System.State': states[0][0] }, relations: [], comments: [] };
      need([story, 'Epic'].includes(i.fields['System.WorkItemType']), 'type');
      patch(i, ops);
      items.push(i);
      return i;
    }],
    ['GET', /^\/wit\/workitems\/(\d+)$/, ([id]) => find(id)],
    ['PATCH', /^\/wit\/workitems\/(\d+)$/, ([id], ops) => patch(find(id), ops)],
    ['GET', /^\/wit\/workItems\/(\d+)\/comments$/, ([id], _, q) => (v(q, '7.1-preview.4'), { comments: find(id).comments, continuationToken: null })],
    ['POST', /^\/wit\/workItems\/(\d+)\/comments$/, ([id], b) => (find(id).comments.push({ text: b.text }), find(id).rev += 1, {})],
    ['GET', /^\/wiki\/wikis\/Docs\/pages$/, (_, b, q) => {
      const p = pages[q.get('path')];
      if (!p) throw Object.assign(new Error('no page'), { status: 404 });
      return [p, { ETag: `"${p.version}"` }];
    }],
    ['PUT', /^\/wiki\/wikis\/Docs\/pages$/, (_, b, q, h) => {
      const at = q.get('path');
      const parent = at.slice(0, at.lastIndexOf('/'));
      need(!parent || pages[parent], 'ancestor page');
      if (pages[at] && h['if-match'] !== `"${pages[at].version}"`) throw Object.assign(new Error('etag'), { status: 412 });
      pages[at] = { content: b.content, version: (pages[at]?.version || 0) + 1 };
      return pages[at];
    }],
  ];
  return { items, find, pages, set: (id, state) => patch(find(id), [{ op: 'add', path: '/fields/System.State', value: state }]), base: 'https://dev.azure.com/contoso/Web%20Shop/_apis', routes };
}

function fakeConfluence() {
  const pages = [];
  const routes = [
    ['GET', /^\/spaces$/, (_, b, q) => ({ results: q.get('keys') === 'ENG' ? [{ id: '77' }] : [] })],
    ['GET', /^\/pages$/, (_, b, q) => ({ results: pages.filter((p) => p.title === q.get('title') && p.spaceId === q.get('space-id')) })],
    ['GET', /^\/pages\/(\d+)$/, ([id]) => pages[id - 1]],
    ['POST', /^\/pages$/, (_, b) => {
      need(b.body.representation === 'storage' && b.status === 'current' && !pages.some((p) => p.title === b.title), 'page');
      pages.push({ ...b, id: String(pages.length + 1), body: { storage: { value: b.body.value } }, version: { number: 1, message: '' } });
      return pages.at(-1);
    }],
    ['PUT', /^\/pages\/(\d+)$/, ([id], b) => {
      const p = pages[id - 1];
      if (b.version.number !== p.version.number + 1) throw Object.assign(new Error('version'), { status: 409 });
      return Object.assign(p, { title: b.title, body: { storage: { value: b.body.value } }, version: b.version });
    }],
  ];
  return { pages, base: 'https://contoso.atlassian.net/wiki/api/v2', routes };
}

// `state.down` makes every request fail, `state.calls` counts them.
function handler(fakes, state = {}) {
  return (method, url, body, headers) => {
    state.calls = (state.calls || 0) + 1;
    if (state.down) return answer(503, { message: 'down for maintenance' });
    const fake = fakes.find((f) => url.startsWith(`${f.base}/`));
    if (!fake || !/^(Basic|Bearer) /.test(headers.authorization || '')) return answer(fake ? 401 : 404);
    const { pathname, searchParams } = new URL(`http://x${url.slice(fake.base.length)}`);
    for (const [m, re, act] of fake.routes) {
      const hit = m === method && re.exec(pathname);
      if (!hit) continue;
      try {
        const out = act(hit.slice(1), body && JSON.parse(body), searchParams, headers);
        return Array.isArray(out) ? answer(200, out[0], out[1]) : answer(out === undefined ? 204 : 200, out);
      } catch (e) {
        return answer(e.status || 500, { message: e.message });
      }
    }
    return answer(404, { message: `no route ${method} ${pathname}` });
  };
}

function install(...fakes) {
  const state = {};
  const handle = handler(fakes, state);
  globalThis.fetch = async (url, { method, body, headers }) => {
    const out = handle(method, url, body, Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v])));
    return new Response(out.status === 204 ? null : out.body, { status: out.status, headers: out.headers });
  };
  return state;
}

async function serve(...fakes) {
  const state = {};
  const handle = handler(fakes, state);
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', () => {
      const out = handle(req.method, req.headers['x-real-url'], body, req.headers);
      res.writeHead(out.status, out.headers).end(out.body);
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { state, env: { ...ENV, KL_FAKE_TRACKER: `http://127.0.0.1:${server.address().port}`, NODE_OPTIONS: `--require "${__filename.replace(/\\/g, '/')}"` }, close: () => new Promise((r) => server.close(r)) };
}

if (process.env.KL_FAKE_TRACKER) {
  const real = globalThis.fetch;
  globalThis.fetch = (url, init) => real(process.env.KL_FAKE_TRACKER, { ...init, headers: { ...init.headers, 'x-real-url': url, connection: 'close' }, ...(['GET', 'DELETE'].includes(init.method) ? {} : { body: init.body }) });
}

module.exports = { ENV, fakeJira, fakeAzure, fakeConfluence, install, serve };
