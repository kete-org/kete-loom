'use strict';

const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const fs = require('fs');
const { html, items, withHealth } = require('../scripts/build-site');
const catalog = require('../catalog.json');

test('the catalog site lists every item and loads nothing from elsewhere', () => {
  const total = ['skills', 'agents', 'commands', 'rules', 'hooks', 'mcp'].reduce((n, k) => n + catalog[k].length, 0);
  assert.strictEqual(items.length, total);
  assert.doesNotMatch(html, /<script[^>]+src=|<link[^>]+href=|@import|url\(http/i, 'no external scripts, styles or fonts');
  const data = html.slice(html.indexOf('<script id="data"'), html.indexOf('</script>', html.indexOf('<script id="data"')));
  assert.doesNotMatch(data.slice(data.indexOf('>') + 1), /</, 'embedded data cannot close its script tag');
  assert.ok(items.every((i) => i.install.startsWith('npx @ketecode/loom install --')));
});

test('the site shows the MCP health table when there is one, and no empty section otherwise', () => {
  const page = withHealth({ at: '2026-12-25T00:00:00Z', servers: [{ name: 'github', status: 'ok', detail: 'asks for sign-in, as expected' }] });
  assert.match(page, /<h2>MCP server health<\/h2>[\s\S]*1 of 1 fine[\s\S]*github/);
  assert.doesNotMatch(withHealth(null), /MCP server health<\/h2>|<!--health-->/);
});

test('the MCP health line does not make servers it cannot check look broken', () => {
  const at = '2026-01-02T00:00:00Z';
  const row = (name, status) => ({ name, status, detail: 'd' });
  const { healthTable } = require('../scripts/mcp-health');
  assert.match(healthTable({ at, servers: [row('a', 'ok'), row('b', 'not checked')] }), />1 of 1 fine when last checked on 2026-01-02\. 1 more is installed by hand, so it can't be checked here\. /);
  assert.match(healthTable({ at, servers: [row('a', 'ok'), row('b', 'problem')] }), />1 of 2 fine when last checked on 2026-01-02\. The check/);
});

test('the quick start only names commands its profile installs', () => {
  const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
  const profiles = JSON.parse(read('profiles.json'));
  const commands = (name) => [...(profiles[name].commands || []), ...(profiles[name].extends || []).flatMap(commands)];
  const readme = read('README.md'), start = readme.slice(readme.indexOf('Coding agents are quick'), readme.indexOf('### Any agent'));
  const intro = start.slice(0, start.indexOf('Leave out')), steps = start.slice(start.indexOf('### Quick start'));
  const named = [...(intro + steps).matchAll(/`\/([a-z-]+)`/g)].map((m) => m[1]);
  assert.ok(named.length >= 6, `found only ${named.length} commands`);
  assert.deepStrictEqual(named.filter((c) => !commands('developer').includes(c)), []);
});
