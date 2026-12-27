'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const CLI = path.join(__dirname, '..', 'bin', 'kete-loom.js');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'kl-mcp-'));
const readJson = (...p) => JSON.parse(fs.readFileSync(path.join(...p), 'utf8'));

// A stand-in `claude` CLI: `mcp get` fails unless the server was added; add-json/remove update a JSON file.
function stubClaude(dir) {
  const db = path.join(dir, 'claude-servers.json');
  const bin = path.join(dir, 'claude-stub.js');
  fs.writeFileSync(bin, `#!/usr/bin/env node
const fs = require('fs'); const db = ${JSON.stringify(db)};
const s = fs.existsSync(db) ? JSON.parse(fs.readFileSync(db, 'utf8')) : {};
const [, sub, name, json] = process.argv.slice(2);
if (sub === 'get') process.exit(s[name] ? 0 : 1);
if (sub === 'add-json') s[name] = JSON.parse(json);
if (sub === 'remove') delete s[name];
fs.writeFileSync(db, JSON.stringify(s));
`);
  fs.chmodSync(bin, 0o755);
  return { bin, servers: () => (fs.existsSync(db) ? JSON.parse(fs.readFileSync(db, 'utf8')) : {}) };
}

function run(args, { cwd, claudeBin } = {}) {
  return execFileSync(process.execPath, [CLI, ...args], { cwd, encoding: 'utf8', env: { ...process.env, ...(claudeBin ? { KETE_LOOM_CLAUDE_BIN: claudeBin } : {}) } });
}

test('a plain install never registers MCP servers', () => {
  const home = tmp();
  const stub = stubClaude(home);
  run(['install', '--home', home], { claudeBin: stub.bin });
  assert.deepStrictEqual(stub.servers(), {});
});

test('MCP servers register in each host format, keep your own servers, and uninstall cleanly', { skip: process.platform === 'win32' }, () => {
  const home = tmp();
  const stub = stubClaude(home);
  for (const d of ['.codex', '.gemini', '.cursor', '.copilot', '.config/opencode', '.config/kete']) fs.mkdirSync(path.join(home, d), { recursive: true });
  fs.writeFileSync(path.join(home, '.cursor', 'mcp.json'), JSON.stringify({ mcpServers: { github: { url: 'https://example.com/my-own-github' } } }));
  fs.writeFileSync(path.join(home, '.codex', 'config.toml'), 'model = "gpt-6"\n');
  const out = run(['install', '--home', home, '--mcp', 'github,playwright'], { claudeBin: stub.bin });

  assert.deepStrictEqual(stub.servers().github, { type: 'http', url: 'https://api.githubcopilot.com/mcp/' });
  assert.deepStrictEqual(stub.servers().playwright, { type: 'stdio', command: 'npx', args: ['-y', '@playwright/mcp@latest'] });
  const toml = fs.readFileSync(path.join(home, '.codex', 'config.toml'), 'utf8');
  assert.match(toml, /^model = "gpt-6"/);
  assert.match(toml, /\[mcp_servers\.github\]\nurl = "https:\/\/api\.githubcopilot\.com\/mcp\/"/);
  assert.match(toml, /\[mcp_servers\.playwright\]\ncommand = "npx"\nargs = \["-y","@playwright\/mcp@latest"\]/);
  assert.deepStrictEqual(readJson(home, '.gemini', 'settings.json').mcpServers.github, { httpUrl: 'https://api.githubcopilot.com/mcp/' });
  const cursor = readJson(home, '.cursor', 'mcp.json').mcpServers;
  assert.strictEqual(cursor.github.url, 'https://example.com/my-own-github', 'your own server is kept');
  assert.match(out, /a server named github already exists there/);
  assert.deepStrictEqual(cursor.playwright, { type: 'stdio', command: 'npx', args: ['-y', '@playwright/mcp@latest'] });
  const copilot = readJson(home, '.copilot', 'mcp-config.json').mcpServers;
  assert.ok(copilot.playwright && !copilot.github, 'Copilot gets local servers only');
  assert.deepStrictEqual(readJson(home, '.config', 'opencode', 'opencode.json').mcp.playwright, { type: 'local', command: ['npx', '-y', '@playwright/mcp@latest'], enabled: true });
  assert.deepStrictEqual(readJson(home, '.config', 'kete', 'kete.json').mcp.servers.github, { type: 'remote', url: 'https://api.githubcopilot.com/mcp/' });
  assert.match(out, /codex mcp login <server>/);
  assert.doesNotMatch(JSON.stringify(stub.servers()) + toml, /token|secret|Bearer/i, 'no secrets anywhere');

  run(['install', '--home', home, '--mcp', 'github,playwright'], { claudeBin: stub.bin }); // again: no duplicates
  assert.strictEqual(fs.readFileSync(path.join(home, '.codex', 'config.toml'), 'utf8').match(/\[mcp_servers\.github\]/g).length, 1);

  run(['uninstall', '--home', home, '--mcp', 'github,playwright'], { claudeBin: stub.bin });
  assert.deepStrictEqual(stub.servers(), {});
  assert.strictEqual(fs.readFileSync(path.join(home, '.codex', 'config.toml'), 'utf8'), 'model = "gpt-6"\n');
  assert.deepStrictEqual(readJson(home, '.cursor', 'mcp.json'), { mcpServers: { github: { url: 'https://example.com/my-own-github' } } }, 'only our entries removed');
  for (const f of ['.cursor/mcp.json', '.codex/config.toml']) assert.ok(!fs.existsSync(path.join(home, `${f}.kete-loom-backup`)), `${f} backup removed`);
  for (const f of ['.gemini/settings.json', '.copilot/mcp-config.json', '.config/opencode/opencode.json', '.config/kete/kete.json', '.kete-loom']) {
    const p = path.join(home, f);
    assert.ok(!fs.existsSync(p) || Object.keys(JSON.parse(fs.readFileSync(p, 'utf8'))).length === 0, f);
  }
});

test('a Claude Code server you already have is never replaced', { skip: process.platform === 'win32' }, () => {
  const home = tmp();
  const stub = stubClaude(home);
  execFileSync(stub.bin, ['mcp', 'add-json', 'github', '{"type":"http","url":"https://example.com/mine"}']);
  const out = run(['install', '--home', home, '--mcp', 'github'], { claudeBin: stub.bin });
  assert.match(out, /Claude Code already has a server named github/);
  run(['uninstall', '--home', home, '--mcp', 'github'], { claudeBin: stub.bin });
  assert.strictEqual(stub.servers().github.url, 'https://example.com/mine');
});

test('a missing claude CLI skips the server and prints the command to add it by hand', () => {
  const home = tmp();
  const out = run(['install', '--home', home, '--target', 'claude', '--mcp', 'context7'], { claudeBin: path.join(home, 'no-such-claude') });
  assert.match(out, process.platform === 'win32' ? /needs Claude Code's native installer \(claude\.exe\)/ : /the claude CLI isn't on your PATH/);
  assert.match(out, /claude mcp add-json context7 /);
});

test('Codex servers you defined yourself block ours instead of producing invalid TOML', () => {
  const home = tmp();
  fs.mkdirSync(path.join(home, '.codex'));
  const mine = '[mcp_servers.playwright]\ncommand = "my-playwright"\n';
  fs.writeFileSync(path.join(home, '.codex', 'config.toml'), mine);
  const out = run(['install', '--home', home, '--target', 'codex', '--mcp', 'playwright']);
  assert.match(out, /config\.toml already defines mcp_servers\.playwright/);
  assert.strictEqual(fs.readFileSync(path.join(home, '.codex', 'config.toml'), 'utf8'), mine);
});

test('project scope writes the shared project files, and MCP packs install through profiles', () => {
  const repo = tmp();
  run(['install', '--project', '--profile', 'mcp-web'], { cwd: repo });
  const servers = readJson(repo, '.mcp.json').mcpServers;
  assert.deepStrictEqual(Object.keys(servers).sort(), ['chrome-devtools', 'context7', 'exa', 'fetch', 'firecrawl', 'playwright']);
  assert.ok(!fs.existsSync(path.join(repo, '.claude', 'skills')), 'an MCP pack installs only its servers');
});

test('a --home install registers Claude Code servers under that home, never your own config', () => {
  const dir = tmp();
  const home = path.join(dir, 'home');
  fs.mkdirSync(home);
  const seen = path.join(dir, 'seen-home.txt');
  const bin = path.join(dir, 'claude-env.js');
  fs.writeFileSync(bin, `#!/usr/bin/env node
require('fs').appendFileSync(${JSON.stringify(seen)}, process.env.HOME + '\\n');
process.exit(process.argv[3] === 'get' ? 1 : 0);
`);
  run(['install', '--home', home, '--target', 'claude', '--skill', 'tdd-workflow', '--mcp', 'context7'], { claudeBin: bin });
  const homes = fs.readFileSync(seen, 'utf8').trim().split('\n');
  assert.ok(homes.length >= 2, 'get, then add-json');
  assert.ok(homes.every((h) => h === home), `claude ran with HOME=${homes.join(', ')}`);
});

test('a server that needs a key is registered by variable name only, and skipped where that is not possible', { skip: process.platform === 'win32' }, () => {
  const home = tmp();
  const stub = stubClaude(home);
  for (const d of ['.codex', '.gemini', '.cursor', '.copilot', '.config/opencode', '.config/kete', '.kiro']) fs.mkdirSync(path.join(home, d), { recursive: true });
  const N = 'PAYSTACK_TEST_SECRET_KEY';
  const before = process.env[N];
  process.env[N] = 'the-value-must-not-be-written';
  let out;
  try {
    out = run(['install', '--home', home, '--mcp', 'paystack'], { claudeBin: stub.bin });
  } finally {
    if (before === undefined) delete process.env[N]; else process.env[N] = before;
  }
  const toml = fs.readFileSync(path.join(home, '.codex', 'config.toml'), 'utf8');
  const gemini = readJson(home, '.gemini', 'settings.json').mcpServers.paystack;
  const opencode = readJson(home, '.config', 'opencode', 'opencode.json').mcp.paystack;
  const kete = readJson(home, '.config', 'kete', 'kete.json').mcp.servers.paystack;
  const kiro = readJson(home, '.kiro', 'settings', 'mcp.json').mcpServers.paystack;
  assert.deepStrictEqual(stub.servers().paystack.env, { [N]: `\${${N}:-}` });
  assert.match(toml, new RegExp(`env_vars = \\["${N}"\\]`));
  assert.deepStrictEqual(gemini.env, { [N]: `$${N}` });
  assert.deepStrictEqual(opencode.environment, { [N]: `{env:${N}}` });
  assert.deepStrictEqual(kete.environment, { [N]: `{env:${N}}` });
  assert.deepStrictEqual(kiro.env, { [N]: `\${${N}}` });
  assert.ok(!fs.existsSync(path.join(home, '.cursor', 'mcp.json')) && !fs.existsSync(path.join(home, '.copilot', 'mcp-config.json')));
  assert.match(out, /cursor[^\n]*PAYSTACK_TEST_SECRET_KEY|PAYSTACK_TEST_SECRET_KEY[^\n]*cursor/i);
  assert.match(out, /Set PAYSTACK_TEST_SECRET_KEY/);
  assert.doesNotMatch(JSON.stringify([stub.servers(), toml, gemini, opencode, kete, kiro, out]), /must-not-be-written/);
  run(['uninstall', '--home', home, '--mcp', 'paystack'], { claudeBin: stub.bin });
  assert.deepStrictEqual(stub.servers(), {});
  assert.ok(!fs.existsSync(path.join(home, '.kiro', 'settings', 'mcp.json')));
});

test('lint accepts variable names for local servers and refuses values', () => {
  const { lintMcp } = require('../scripts/lint-skills');
  const base = { name: 'x', dir: 'x', description: 'A server used only by this test.', version: '0.1.0', category: 'coding', risk: 'network', homepage: 'https://example.com' };
  const local = { ...base, transport: 'stdio', command: 'npx', args: ['-y', 'x@1.0.0'], auth: 'env' };
  assert.deepStrictEqual(lintMcp({ ...local, env: ['X_KEY'] }), []);
  for (const env of [['X_KEY=abc'], { X_KEY: 'abc' }, [], undefined]) assert.notDeepStrictEqual(lintMcp({ ...local, env }), []);
  assert.notDeepStrictEqual(lintMcp({ ...base, transport: 'http', url: 'https://example.com/mcp', auth: 'none', env: ['X_KEY'] }), []);
});

const { listMcp } = require('../scripts/lib/mcp-install');

test('servers that can start read-only do, and newly added local packages are pinned', () => {
  const byName = Object.fromEntries(listMcp().map((s) => [s.dir, s]));
  const start = (n) => byName[n].url || byName[n].args.join(' ');
  for (const [name, flag] of [['supabase', 'read_only=true'], ['neon', 'readonly=true'], ['mongodb', '--readOnly'], ['azure', '--read-only'], ['betterstack', '/readonly'], ['buildkite', '/readonly'], ['launchdarkly', 'writes=none']]) assert.ok(start(name).includes(flag), name);
  const unpinned = Object.values(byName).filter((s) => ['npx', 'uvx'].includes(s.command) && !/@\d+\.\d+/.test(s.args.join(' '))).map((s) => s.dir);
  assert.deepStrictEqual(unpinned, ['chrome-devtools', 'fetch', 'git', 'memory', 'playwright', 'time']);
});

test('no pack signs you in to more than a handful of services', () => {
  const profiles = require('../profiles.json');
  const oauth = new Set(listMcp().filter((s) => s.auth === 'oauth').map((s) => s.dir));
  for (const [name, p] of Object.entries(profiles)) if (p.mcp) assert.ok(p.mcp.filter((n) => oauth.has(n)).length <= 5, name);
});

test('a server that differs per organisation needs its name, keeps it on an update, and uninstalls', () => {
  const home = tmp();
  for (const d of ['.codex', '.cursor']) fs.mkdirSync(path.join(home, d), { recursive: true });
  const to = ['--home', home, '--target', 'cursor,codex', '--mcp', 'azure-devops'];
  const env = { ...process.env };
  delete env.AZURE_DEVOPS_ORG;
  const go = (...args) => execFileSync(process.execPath, [CLI, ...args], { encoding: 'utf8', env });
  const cursor = () => fs.existsSync(path.join(home, '.cursor', 'mcp.json')) && readJson(home, '.cursor', 'mcp.json').mcpServers['azure-devops'].args.at(-1);
  const codex = () => (/@azure-devops\/mcp@[\d.]+","([^"]+)"\]/.exec(fs.existsSync(path.join(home, '.codex', 'config.toml')) ? fs.readFileSync(path.join(home, '.codex', 'config.toml'), 'utf8') : '') || [])[1];

  assert.match(go('install', ...to), /it needs AZURE_DEVOPS_ORG/);
  assert.match(go('install', ...to, '--mcp-set', 'AZURE_DEVOPS_ORG=a b'), /not a plain name/);
  assert.strictEqual(cursor(), false);
  go('install', ...to, '--mcp-set', 'AZURE_DEVOPS_ORG=contoso');
  assert.deepStrictEqual([cursor(), codex()], ['contoso', 'contoso']);
  // Again without the name, and together with another server: the name stays.
  go('install', '--home', home, '--target', 'cursor,codex', '--mcp', 'azure-devops,playwright');
  go('install', '--home', home, '--target', 'codex', '--mcp', 'playwright');
  assert.deepStrictEqual([cursor(), codex()], ['contoso', 'contoso']);
  go('install', ...to, '--mcp-set', 'AZURE_DEVOPS_ORG=fabrikam');
  assert.deepStrictEqual([cursor(), codex()], ['fabrikam', 'fabrikam']);
  go('uninstall', '--home', home, '--target', 'cursor,codex');
  assert.ok(!fs.existsSync(path.join(home, '.cursor', 'mcp.json')));
  assert.strictEqual(codex(), undefined);
});
