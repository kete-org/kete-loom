'use strict';

const test = require('node:test');
const assert = require('node:assert');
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
