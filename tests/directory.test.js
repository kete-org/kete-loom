'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { plan, LIMITS, OUT_DIR } = require('../scripts/build-directory');
const { listSkills, listAgents, listCommands } = require('../scripts/lib/skills');

const plugins = plan();
const all = (kind) => plugins.flatMap((p) => p.items.filter((i) => i.kind === kind).map((i) => i.dir));
const RESERVED = ['claude', 'anthropic', 'official', 'plugin', 'mcp', 'test'];
const ALLOWED_KEYS = {
  skills: ['name', 'description', 'license', 'compatibility', 'metadata'],
  agents: ['name', 'description', 'tools'],
  commands: ['description', 'argument-hint'],
};

test('every directory plugin stays inside the directory limits for unverified organisations', () => {
  assert.ok(plugins.length > 1);
  const names = plugins.map((p) => p.name);
  assert.strictEqual(new Set(names).size, names.length, 'plugin names are unique');
  for (const p of plugins) {
    assert.match(p.name, /^[a-z0-9-]{1,64}$/);
    assert.ok(!RESERVED.includes(p.name));
    const files = Object.entries(p.files);
    const bytes = files.reduce((n, [, c]) => n + Buffer.byteLength(c), 0);
    assert.ok(bytes <= LIMITS.bytes, `${p.name} is ${bytes} bytes`);
    assert.ok(files.length <= LIMITS.files, `${p.name} has ${files.length} files`);
    for (const [rel, content] of files) {
      assert.match(rel, /^(LICENSE|README\.md|\.claude-plugin\/plugin\.json|(skills|agents|commands)\/[A-Za-z0-9._/-]+\.(md|json|ya?ml))$/, `${p.name}/${rel} is an allowed file`);
      assert.doesNotMatch(path.basename(rel), /^(agents|claude|claude\.local)\.md$/i, `${p.name}/${rel} has a reserved name`);
      assert.doesNotMatch(rel, /\/(scripts|evals)\//, `${p.name}/${rel} ships no scripts or evals`);
      assert.ok(!content.startsWith('#!'), `${p.name}/${rel} starts with #!`);
      assert.ok(!content.includes('\0'), `${p.name}/${rel} has a NUL byte`);
    }
    assert.ok(p.files['README.md'].split(/\s+/).filter(Boolean).length >= 40, `${p.name} README has at least 40 words`);
    const manifest = JSON.parse(p.files['.claude-plugin/plugin.json']);
    assert.strictEqual(manifest.name, p.name);
    assert.ok(manifest.license && manifest.version && manifest.description && manifest.author);
  }
});

test('frontmatter is plain quoted key: value lines with only allowed keys', () => {
  for (const p of plugins) {
    for (const [rel, content] of Object.entries(p.files)) {
      const kind = rel.split('/')[0];
      if (!ALLOWED_KEYS[kind] || !rel.endsWith('.md') || (kind === 'skills' && !rel.endsWith('/SKILL.md'))) continue;
      const m = content.match(/^---\n([\s\S]*?)\n---\n/);
      assert.ok(m, `${p.name}/${rel} has frontmatter`);
      let inMetadata = false;
      for (const line of m[1].split('\n')) {
        if (inMetadata && /^ {2}[a-z0-9/-]+: "(?:[^"\\]|\\.)*"$/.test(line)) continue;
        const kv = line.match(/^([a-z-]+):(?: (.*))?$/);
        assert.ok(kv, `${p.name}/${rel}: "${line}" is a plain key: value line`);
        assert.ok(ALLOWED_KEYS[kind].includes(kv[1]), `${p.name}/${rel}: key ${kv[1]} is allowed`);
        inMetadata = kv[1] === 'metadata' && kv[2] === undefined;
        if (!inMetadata) assert.match(kv[2], /^"(?:[^"\\]|\\.)*"$/, `${p.name}/${rel}: ${kv[1]} is double-quoted`);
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

test('the committed directory/ folder matches what the build produces', () => {
  const onDisk = {};
  const walk = (dir, rel = '') => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) walk(path.join(dir, e.name), r);
      else onDisk[r] = fs.readFileSync(path.join(dir, e.name), 'utf8').replace(/\r\n/g, '\n'); // Windows checkouts may use CRLF
    }
  };
  assert.ok(fs.existsSync(OUT_DIR), "directory/ exists (run 'npm run catalog')");
  walk(OUT_DIR);
  const expected = {};
  for (const p of plugins) for (const [rel, c] of Object.entries(p.files)) expected[`${p.name}/${rel}`] = c;
  assert.deepStrictEqual(Object.keys(onDisk).sort(), Object.keys(expected).sort(), "directory/ file list is stale: run 'npm run catalog'");
  for (const k of Object.keys(expected)) assert.strictEqual(onDisk[k], expected[k], `directory/${k} is stale: run 'npm run catalog'`);
});
