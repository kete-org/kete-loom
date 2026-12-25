#!/usr/bin/env node
'use strict';

// Checks that every server in mcp/ still exists and behaves as its config says: remote servers must answer
// the MCP greeting or say where to sign in, and local ones must still be in their package registry.
// It never signs in, never calls a tool, and never starts a local server.
// Usage: node scripts/mcp-health.js [--out health.json] [name]...
// Exit: 0 all fine, 1 at least one problem, 2 bad arguments. The weekly "Catalog site" workflow publishes the result.

const fs = require('fs');
const { listMcp } = require('./lib/mcp-install');

const TIMEOUT = 15000;
const MAX_BODY = 256 * 1024;
const RETRY_AFTER = [2000, 6000];
const GREETING = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'kete-loom-health', version: '1.0' } } });

const ok = (detail) => ({ status: 'ok', detail });
const problem = (detail) => ({ status: 'problem', detail });
const unchecked = (detail) => ({ status: 'not checked', detail });

// Tries again after a dropped connection, a rate limit or a server error, so a short outage isn't reported.
async function request(url, init, { fetch, wait }) {
  for (let i = 0; ; i++) {
    let res = null;
    let error = null;
    try {
      res = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT), ...init });
    } catch (e) {
      error = (e.cause && e.cause.code) || e.message;
    }
    if (res && res.status !== 429 && res.status < 500) return { res };
    if (i === RETRY_AFTER.length) return res ? { res } : { error };
    if (res) await res.body?.cancel();
    await wait(RETRY_AFTER[i]);
  }
}

// Reads until `found` is happy: an event stream may stay open long after its first message.
async function read(res, found) {
  const decoder = new TextDecoder();
  let text = '';
  if (!res.body) return null;
  for await (const chunk of res.body) {
    text += decoder.decode(chunk, { stream: true });
    const value = found(text);
    if (value || text.length > MAX_BODY) return value;
  }
  return null;
}
const parse = (s) => {
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
};
const greeting = (text) => [text, ...text.split(/\r?\n/).filter((l) => l.startsWith('data:')).map((l) => l.slice(5))].map(parse).find((m) => m && m.result && m.result.protocolVersion) || null;

async function getJson(url, tools) {
  const { res, error } = await request(url, { headers: { accept: 'application/json' } }, tools);
  if (error) return { error };
  if (res.status !== 200) {
    await res.body?.cancel();
    return { error: `answers ${res.status}` };
  }
  const data = await read(res, parse).catch(() => null);
  return data ? { data } : { error: 'answers something other than JSON' };
}

async function checkRemote(server, tools) {
  const { res, error } = await request(server.url, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: GREETING }, tools);
  if (error) return problem(`no answer (${error})`);
  if (res.status === 200) return (await read(res, greeting).catch(() => null)) ? ok('answers without sign-in') : problem('answers, but not as an MCP server');
  await res.body?.cancel();
  if (res.status >= 300 && res.status < 400) return problem(`moved to ${res.headers.get('location')}`);
  if (res.status !== 401) return problem(`answers ${res.status}`);
  if (server.auth !== 'oauth') return problem('now asks for sign-in');
  const { origin, pathname } = new URL(server.url);
  const named = (/resource_metadata="?([^",\s]+)/i.exec(res.headers.get('www-authenticate') || '') || [])[1];
  // The address comes from the server, so it is only followed on the server's own host.
  const urls = [named, `${origin}/.well-known/oauth-protected-resource${pathname.replace(/\/$/, '')}`, `${origin}/.well-known/oauth-protected-resource`, `${origin}/.well-known/oauth-authorization-server`]
    .filter((u) => u && u.startsWith(`${origin}/`));
  for (const url of new Set(urls)) {
    const { data } = await getJson(url, tools);
    if (data && (data.authorization_servers?.length || data.authorization_endpoint)) return ok('asks for sign-in, as expected');
  }
  return problem("asks for sign-in, but doesn't say where");
}

async function checkLocal({ command, args }, tools) {
  const spec = args.find((a, i) => !a.startsWith('-') && !(command === 'docker' && i === 0));
  if (command === 'npx') {
    const [, name, version = 'latest'] = /^(@?[^@]+)(?:@(.+))?$/.exec(spec);
    const { data, error } = await getJson(`https://registry.npmjs.org/${name.replace('/', '%2f')}/${version}`, tools);
    if (error) return problem(`npm ${spec}: ${error}`);
    return data.deprecated ? problem(`npm ${spec} is deprecated: ${String(data.deprecated).slice(0, 120)}`) : ok(`on npm (${data.version})`);
  }
  if (command === 'uvx') {
    const { data, error } = await getJson(`https://pypi.org/pypi/${spec.replace('@', '/')}/json`, tools);
    if (error) return problem(`PyPI ${spec}: ${error}`);
    return data.info?.yanked ? problem(`PyPI ${spec}: the latest release was withdrawn`) : ok(`on PyPI (${data.info?.version})`);
  }
  if (command === 'docker') {
    const [image, tag = 'latest'] = spec.split(':');
    const { error } = await getJson(`https://hub.docker.com/v2/repositories/${image}/tags/${tag}`, tools);
    return error ? problem(`Docker Hub ${spec}: ${error}`) : ok(`on Docker Hub (${tag})`);
  }
  return unchecked(`${command} is installed by hand`);
}

const TOOLS = { fetch: (...a) => fetch(...a), wait: (ms) => new Promise((r) => setTimeout(r, ms)) };
const check = (server, tools = TOOLS) => (server.transport === 'http' ? checkRemote : checkLocal)(server, tools);

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
function healthTable({ at, servers }) {
  const good = servers.filter((s) => s.status === 'ok').length;
  const manual = servers.filter((s) => s.status === 'not checked').length;
  const rest = manual ? ` ${manual} more ${manual === 1 ? 'is installed by hand, so it' : 'are installed by hand, so they'} can't be checked here.` : '';
  return `<h2>MCP server health</h2>
<p class="tag">${good} of ${servers.length - manual} fine when last checked on ${esc(at.slice(0, 10))}.${rest} The check asks each remote server for its MCP greeting and looks up each local one in its package registry. It doesn't sign in or run any tools.</p>
<div class="health"><table><thead><tr><th scope="col">Server</th><th scope="col">Result</th><th scope="col">Detail</th></tr></thead><tbody>
${servers.map((s) => `<tr><th scope="row">${esc(s.name)}</th><td>${esc(s.status)}</td><td>${esc(s.detail)}</td></tr>`).join('\n')}
</tbody></table></div>`;
}

async function main(argv) {
  const at = argv.indexOf('--out');
  const out = at < 0 ? null : argv[at + 1];
  const names = argv.filter((a, i) => at < 0 || (i !== at && i !== at + 1));
  const all = listMcp();
  const unknown = names.filter((n) => !all.some((s) => s.dir === n));
  if ((at >= 0 && !out) || unknown.length) {
    console.error(unknown.length ? `mcp-health: unknown server or option: ${unknown.join(', ')}` : 'mcp-health: --out needs a file name');
    return 2;
  }
  const chosen = all.filter((s) => !names.length || names.includes(s.dir));
  const servers = await Promise.all(chosen.map(async (s) => ({ name: s.dir, ...(await check(s).catch((e) => problem(e.message))) })));
  for (const s of servers) console.log(`${s.status === 'ok' ? '✓' : s.status === 'problem' ? '✗' : '-'} ${s.name.padEnd(18)} ${s.detail}`);
  if (out) fs.writeFileSync(out, `${JSON.stringify({ at: new Date().toISOString(), servers }, null, 2)}\n`);
  return servers.some((s) => s.status === 'problem') ? 1 : 0;
}

// process.exit, because a remote server may keep its event stream open.
if (require.main === module) main(process.argv.slice(2)).then((code) => process.exit(code), (e) => { console.error(`mcp-health: ${e.message}`); process.exit(2); });

module.exports = { check, healthTable };
