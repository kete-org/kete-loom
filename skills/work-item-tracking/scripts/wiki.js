'use strict';

// Publishes Markdown to Confluence Cloud or an Azure DevOps wiki, below one page of its own. It only ever changes a
// page it wrote itself and nobody edited since; anything else stops with a message, so no one's text is lost.

const crypto = require('crypto');
const { client, need, name, basic } = require('./rest');
const { azureClient } = require('./azure-boards');
const { toHtml } = require('./text');

const MARK = 'Published by Kete (agent)';
const footer = (from) => `${MARK} from ${from}. Edit the source, not this page.`;
const theirs = (title) => new Error(`the wiki page "${title}" was written or edited by a person; rename or remove it, or publish somewhere else`);

function openConfluence({ space }, { env = process.env, sleep } = {}) {
  const [host, email, token] = need(env, ['JIRA_SITE', 'JIRA_EMAIL', 'JIRA_API_TOKEN']);
  const site = `https://${name(host.replace(/\.atlassian\.net$/, ''), 'JIRA_SITE')}.atlassian.net`;
  const api = client({ service: 'Confluence', base: `${site}/wiki/api/v2`, auth: basic(email, token), sleep });
  let spaceId;

  async function put(title, text, from, parentId) {
    if (!spaceId) {
      const { results } = await api('GET', `/spaces?keys=${encodeURIComponent(space)}`);
      if (!results.length) throw new Error(`there is no Confluence space ${space}, or this account cannot see it`);
      spaceId = results[0].id;
    }
    const { results: [found] } = await api('GET', `/pages?space-id=${spaceId}&title=${encodeURIComponent(title)}&status=current`);
    const body = { representation: 'storage', value: `${toHtml(text)}<hr /><p>${footer(from)}</p>` };
    const url = (id) => `${site}/wiki/pages/viewpage.action?pageId=${id}`;
    if (!found) {
      const { id } = await api('POST', '/pages', { spaceId, ...(parentId ? { parentId } : {}), title, status: 'current', body });
      return { id, url: url(id) };
    }
    const page = await api('GET', `/pages/${found.id}?body-format=storage`);
    // The first version has no message; every later one of ours has.
    if (!page.body.storage.value.includes(MARK) || (page.version.number > 1 && page.version.message !== MARK)) throw theirs(title);
    await api('PUT', `/pages/${found.id}`, { id: found.id, status: 'current', title, body, version: { number: page.version.number + 1, message: MARK } });
    return { id: found.id, url: url(found.id) };
  }
  return { name: 'confluence', put };
}

function openAzureWiki({ space, project }, { env = process.env, sleep } = {}) {
  const { base, api } = azureClient({ project, env, sleep });
  const hash = (s) => crypto.createHash('sha256').update(s.trim()).digest('hex').slice(0, 16);
  const wiki = `/wiki/wikis/${encodeURIComponent(space)}/pages`;

  async function put(title, text, from, parent = '') {
    // A slash would make a subpage, and the wiki refuses the rest.
    const path = `${parent}/${title.replace(/[\\/#:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim()}`;
    const at = `${wiki}?path=${encodeURIComponent(path)}&api-version=7.1`;
    const found = await api('GET', `${at}&includeContent=true`, undefined, { full: true, missing: true });
    const main = `${text.trim()}\n\n---\n\n${footer(from)}`;
    if (found) {
      const [, written, mark] = /^([\s\S]*)\n<!-- kete:([0-9a-f]{16}) -->\s*$/.exec((found.data.content || '').replace(/\r\n/g, '\n')) || [];
      if (!mark || hash(written) !== mark) throw theirs(title);
    }
    await api('PUT', at, { content: `${main}\n<!-- kete:${hash(main)} -->\n` }, { headers: found ? { 'If-Match': found.headers.get('etag') } : {} });
    return { id: path, url: `${base}/${encodeURIComponent(project)}/_wiki/wikis/${encodeURIComponent(space)}?pagePath=${encodeURIComponent(path)}` };
  }
  return { name: 'azure-wiki', put };
}

function openWiki({ kind, space, project }) {
  if (!space) throw new Error('wiki.space is missing: the Confluence space key, or the name of the Azure DevOps wiki');
  if (kind === 'confluence') return openConfluence({ space });
  if (kind === 'azure-wiki') return openAzureWiki({ space, project });
  throw new Error(`unknown wiki "${kind}"`);
}

module.exports = { openWiki };
