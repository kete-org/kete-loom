'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { check, healthTable } = require('../scripts/mcp-health');

// A stand-in for fetch: url -> Response, function or Error. Records what was asked.
function web(routes) {
  const asked = [];
  const fetch = async (url) => {
    asked.push(String(url));
    let r = routes[String(url)];
    if (Array.isArray(r)) r = r.length > 1 ? r.shift() : r[0];
    if (r instanceof Error) throw r;
    return r ? r() : new Response('', { status: 404 });
  };
  return { fetch, asked, wait: async () => {} };
}
const json = (body, init) => () => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' }, ...init });
const hello = { jsonrpc: '2.0', id: 1, result: { protocolVersion: '2025-06-18', serverInfo: { name: 'x' } } };
const remote = (auth) => ({ dir: 'x', transport: 'http', url: 'https://mcp.example.com/mcp', auth });
const local = (command, ...args) => ({ dir: 'x', transport: 'stdio', command, args });
const URL_ = 'https://mcp.example.com/mcp';
const META = 'https://mcp.example.com/.well-known/oauth-protected-resource/mcp';
const asks = (meta) => () => new Response('', { status: 401, headers: { 'www-authenticate': `Bearer resource_metadata="${meta}"` } });

test('a server without sign-in must answer the MCP greeting, as JSON or as an event stream', async () => {
  assert.strictEqual((await check(remote('none'), web({ [URL_]: json(hello) }))).status, 'ok');
  assert.strictEqual((await check(remote('none'), web({ [URL_]: () => new Response(`event: message\ndata: ${JSON.stringify(hello)}\n\n`, { headers: { 'content-type': 'text/event-stream' } }) }))).status, 'ok');
  const page = await check(remote('none'), web({ [URL_]: () => new Response('<html>Welcome</html>') }));
  assert.strictEqual(page.status, 'problem');
  assert.match((await check(remote('none'), web({ [URL_]: asks(META) }))).detail, /now asks for sign-in/);
});

test('an event stream that never closes does not hang the check', async () => {
  const open = () => new Response(new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(hello)}\n\n`)); } }), { headers: { 'content-type': 'text/event-stream' } });
  assert.strictEqual((await check(remote('none'), web({ [URL_]: open }))).status, 'ok');
});

test('an OAuth server must say where to sign in', async () => {
  const good = { authorization_servers: ['https://auth.example.com'] };
  assert.strictEqual((await check(remote('oauth'), web({ [URL_]: asks(META), [META]: json(good) }))).status, 'ok');
  assert.strictEqual((await check(remote('oauth'), web({ [URL_]: () => new Response('', { status: 401 }), [META]: json(good) }))).status, 'ok');
  assert.strictEqual((await check(remote('oauth'), web({ [URL_]: asks(META) }))).status, 'problem');
});

test('sign-in details on another host are not fetched', async () => {
  const w = web({ [URL_]: asks('http://169.254.169.254/latest/meta-data') });
  await check(remote('oauth'), w);
  assert.ok(w.asked.every((u) => u.startsWith('https://mcp.example.com/')), w.asked.join(', '));
});

test('a moved, missing or broken server is a problem, and a short outage is retried', async () => {
  assert.match((await check(remote('oauth'), web({ [URL_]: () => new Response('', { status: 301, headers: { location: 'https://new.example.com/mcp' } }) }))).detail, /moved to https:\/\/new\.example\.com/);
  assert.strictEqual((await check(remote('oauth'), web({}))).status, 'problem');
  assert.strictEqual((await check(remote('none'), web({ [URL_]: new Error('ECONNREFUSED') }))).status, 'problem');
  assert.strictEqual((await check(remote('none'), web({ [URL_]: [() => new Response('', { status: 503 }), new Error('reset'), json(hello)] }))).status, 'ok');
});

test('local servers are looked up in their registry and never started', async () => {
  const npm = 'https://registry.npmjs.org/@a%2fb/1.2.3';
  const w = web({ [npm]: json({ version: '1.2.3' }) });
  assert.deepStrictEqual([(await check(local('npx', '-y', '@a/b@1.2.3'), w)).status, w.asked], ['ok', [npm]]);
  assert.match((await check(local('npx', '-y', '@a/b@1.2.3'), web({ [npm]: json({ version: '1.2.3', deprecated: 'use c' }) }))).detail, /deprecated/);
  assert.strictEqual((await check(local('npx', '-y', 'b@latest'), web({ 'https://registry.npmjs.org/b/latest': json({ version: '3.0.0' }) }))).status, 'ok');
  assert.strictEqual((await check(local('uvx', 'c'), web({ 'https://pypi.org/pypi/c/json': json({ info: { version: '1', yanked: false } }) }))).status, 'ok');
  const pinned = 'https://pypi.org/pypi/c/1.2/json';
  assert.strictEqual((await check(local('uvx', 'c@1.2'), web({ [pinned]: json({ info: { version: '1.2' } }) }))).status, 'ok');
  assert.strictEqual((await check(local('docker', 'run', '-i', '--rm', 'a/b:1.0', 'stdio'), web({ 'https://hub.docker.com/v2/repositories/a/b/tags/1.0': json({ name: '1.0' }) }))).status, 'ok');
  assert.strictEqual((await check(local('npx', '-y', 'gone@1.0.0'), web({}))).status, 'problem');
  assert.strictEqual((await check(local('own-program', 'mcp'), web({}))).status, 'not checked');
});

test('the published table escapes everything that came from outside', () => {
  const html = healthTable({ at: '2026-12-25T00:00:00Z', servers: [{ name: 'x', status: 'problem', detail: 'moved to https://e.com/<script>' }] });
  assert.doesNotMatch(html, /<script>/);
  assert.match(html, /2026-12-25/);
});
