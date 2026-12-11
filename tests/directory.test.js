'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { plan, placeholders, LIMITS, OUT_DIR } = require('../scripts/build-directory');
const { listSkills, listAgents, listCommands } = require('../scripts/lib/skills');

const plugins = plan();
const all = (kind) => plugins.flatMap((p) => p.items.filter((i) => i.kind === kind).map((i) => i.dir));
const RESERVED = ['claude', 'anthropic', 'official', 'plugin', 'mcp', 'test'];
const ALLOWED_KEYS = {
  skills: ['name', 'description', 'license', 'compatibility'],
  agents: ['name', 'description', 'tools'],
  commands: ['description', 'argument-hint'],
};

test('every directory plugin stays inside the directory limits for unverified organisations', () => {
  assert.ok(plugins.length > 1);
  const names = plugins.map((p) => p.name);
  assert.strictEqual(new Set(names).size, names.length, 'plugin names are unique');
  // A split category is named by contents: skills by letter range, agents and commands in -agents.
  const kinds = (n) => [...new Set(plugins.find((p) => p.name === n).items.map((i) => i.kind))].sort();
  const ranges = names.filter((n) => /^kete-loom-coding-[a-z]-[a-z]$/.test(n));
  assert.deepStrictEqual(names.filter((n) => n.startsWith('kete-loom-coding')).sort(), ['kete-loom-coding', 'kete-loom-coding-agents', ...ranges].sort());
  assert.ok(ranges.length >= 1 && ranges.some((n) => n.endsWith('-z')), 'coding skills continue in letter-range plugins ending at z');
  assert.deepStrictEqual(kinds('kete-loom-coding'), ['skill']);
  assert.deepStrictEqual(kinds('kete-loom-coding-agents'), ['agent', 'command']);
  for (const n of ranges) {
    const [from, to] = n.slice(-3).split('-');
    assert.ok(plugins.find((p) => p.name === n).items.every((i) => i.kind === 'skill' && i.dir[0] >= from && i.dir[0] <= to), `${n} holds only skills from ${from} to ${to}`);
  }
  assert.ok(names.every((n) => !/-\d+$/.test(n)), 'no plugin name ends in a number');
  for (const p of plugins) {
    assert.match(p.name, /^[a-z0-9-]{1,64}$/);
    assert.ok(!RESERVED.includes(p.name));
    const files = Object.entries(p.files);
    // The directory counts every file but images towards the 500 KiB limit.
    const bytes = files.filter(([, c]) => typeof c === 'string').reduce((n, [, c]) => n + Buffer.byteLength(c), 0);
    assert.ok(bytes <= LIMITS.bytes, `${p.name} is ${bytes} bytes`);
    assert.ok(files.length <= LIMITS.files, `${p.name} has ${files.length} files`);
    for (const [rel, content] of files) {
      // The scan refuses images in a plugin that has no live version yet ("Images or fonts that can't be checked").
      assert.strictEqual(typeof content, 'string', `${p.name}/${rel} is text, not an image or other binary`);
      assert.match(rel, /^(LICENSE|README\.md|\.claude-plugin\/plugin\.json|(skills|agents|commands)\/[A-Za-z0-9._/-]+\.(md|json|ya?ml))$/, `${p.name}/${rel} is an allowed file`);
      assert.doesNotMatch(path.basename(rel), /^(agents|claude|claude\.local)\.md$/i, `${p.name}/${rel} has a reserved name`);
      assert.doesNotMatch(rel, /\/(scripts|evals)\//, `${p.name}/${rel} ships no scripts or evals`);
      assert.ok(!content.startsWith('#!'), `${p.name}/${rel} starts with #!`);
      assert.ok(!content.includes('\0'), `${p.name}/${rel} has a NUL byte`);
      for (const [, name] of content.matchAll(/\$\{?([A-Z][A-Z0-9_]*)/g)) assert.doesNotMatch(name, /(^|_)(TOKEN|KEY|SECRET|PASSWORD|AUTH|PAT|CREDENTIALS?)(_|$)/, `${p.name}/${rel} reads $${name} from the user's shell; use a YOUR_ placeholder`);
    }
    assert.ok(p.files['README.md'].split(/\s+/).filter(Boolean).length >= 40, `${p.name} README has at least 40 words`);
    const manifest = JSON.parse(p.files['.claude-plugin/plugin.json']);
    assert.strictEqual(manifest.name, p.name);
    assert.ok(manifest.license && manifest.version && manifest.description && manifest.author);
    // The portal asks for these on the listing page before a submission can complete.
    for (const k of ['privacyPolicyUrl', 'termsOfServiceUrl', 'supportUrl', 'documentationUrl']) assert.match(manifest[k] || '', /^https:\/\//, `${p.name} plugin.json has ${k}`);
  }
});

test('frontmatter is plain quoted key: value lines with only allowed keys', () => {
  for (const p of plugins) {
    for (const [rel, content] of Object.entries(p.files)) {
      const kind = rel.split('/')[0];
      if (!ALLOWED_KEYS[kind] || !rel.endsWith('.md') || (kind === 'skills' && !rel.endsWith('/SKILL.md'))) continue;
      const m = content.match(/^---\n([\s\S]*?)\n---\n/);
      assert.ok(m, `${p.name}/${rel} has frontmatter`);
      for (const line of m[1].split('\n')) {
        const kv = line.match(/^([a-z-]+): (.*)$/);
        assert.ok(kv, `${p.name}/${rel}: "${line}" is a plain key: value line, with nothing nested`);
        assert.ok(ALLOWED_KEYS[kind].includes(kv[1]), `${p.name}/${rel}: key ${kv[1]} is allowed`);
        assert.match(kv[2], /^"(?:[^"\\]|\\.)*"$/, `${p.name}/${rel}: ${kv[1]} is double-quoted`);
      }
    }
  }
});

test('each script-free skill, agent and command is in exactly one directory plugin; script-backed skills are left out', () => {
  const scripted = listSkills().filter((s) => fs.existsSync(path.join(s.path, 'scripts'))).map((s) => s.dir);
  assert.ok(scripted.includes('security-review'), 'the fixture assumption holds');
  assert.deepStrictEqual(all('skill').sort(), listSkills().map((s) => s.dir).filter((d) => !scripted.includes(d)).sort());
  assert.deepStrictEqual(all('agent').sort(), listAgents().map((a) => a.dir).sort());
  assert.deepStrictEqual(all('command').sort(), listCommands().map((c) => c.dir).sort());
  for (const p of plugins) for (const s of scripted) assert.ok(p.files['README.md'].includes(s), `${p.name} README names the left-out ${s}`);
});

test('plugins declare each catalogue MCP server their text points to, and never ask for a local one', () => {
  const remote = fs.readdirSync(path.join(__dirname, '..', 'mcp')).map((f) => require(`../mcp/${f}`)).filter((s) => s.transport === 'http');
  let declared = 0;
  for (const p of plugins) {
    const text = Object.values(p.files).filter((c) => typeof c === 'string').join('\n');
    const manifest = JSON.parse(p.files['.claude-plugin/plugin.json']);
    for (const s of remote) {
      if (!text.includes(s.url)) continue;
      declared++;
      assert.deepStrictEqual((manifest.mcpServers || {})[s.name], { type: 'http', url: s.url }, `${p.name} declares the ${s.name} server its text uses`);
    }
    for (const [name, entry] of Object.entries(manifest.mcpServers || {})) {
      assert.deepStrictEqual(Object.keys(entry).sort(), ['type', 'url'], `${p.name} ${name} is a plain remote entry`);
      assert.match(entry.url, /^https:\/\//);
    }
    assert.doesNotMatch(text, /\bmcp\/[a-z0-9-]+\.json\b/, `${p.name} points at a repo path that isn't in the plugin`);
    assert.doesNotMatch(text, /@azure-devops\/mcp|directory:omit/, `${p.name} sets up a local MCP server or leaks a build marker`);
  }
  assert.ok(declared >= 2, 'the Atlassian and Trello servers are declared somewhere');
});

test('secret-style shell variables become YOUR_ placeholders and other variables stay', () => {
  assert.strictEqual(placeholders('curl -u "$BITBUCKET_EMAIL:${BITBUCKET_API_TOKEN}" $JIRA_AUTH $API_KEY'), 'curl -u "$BITBUCKET_EMAIL:YOUR_BITBUCKET_API_TOKEN" YOUR_JIRA_AUTH YOUR_API_KEY');
  assert.strictEqual(placeholders('$LOAD_PATH $HOME $ARGUMENTS $KEYBOARD process.env.STRIPE_SECRET_KEY'), '$LOAD_PATH $HOME $ARGUMENTS $KEYBOARD process.env.STRIPE_SECRET_KEY');
});

test('the committed directory/ folder matches what the build produces', () => {
  const onDisk = {};
  const walk = (dir, rel = '') => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) walk(path.join(dir, e.name), r);
      else if (e.name.endsWith('.png')) onDisk[r] = fs.readFileSync(path.join(dir, e.name));
      else onDisk[r] = fs.readFileSync(path.join(dir, e.name), 'utf8').replace(/\r\n/g, '\n'); // Windows checkouts may use CRLF
    }
  };
  assert.ok(fs.existsSync(OUT_DIR), "directory/ exists (run 'npm run catalog')");
  walk(OUT_DIR);
  const expected = {};
  for (const p of plugins) for (const [rel, c] of Object.entries(p.files)) expected[`${p.name}/${rel}`] = c;
  assert.deepStrictEqual(Object.keys(onDisk).sort(), Object.keys(expected).sort(), "directory/ file list is stale: run 'npm run catalog'");
  for (const k of Object.keys(expected)) assert.ok(Buffer.isBuffer(expected[k]) ? expected[k].equals(onDisk[k]) : onDisk[k] === expected[k], `directory/${k} is stale: run 'npm run catalog'`);
});
