#!/usr/bin/env node
'use strict';

// Builds directory/: Kete Loom split into Markdown-only Claude Code plugins, one per category, that fit
// Anthropic's plugin directory limits for organisations that aren't Verified (no hooks, scripts, bin/
// or package files; plain quoted frontmatter; at most 500 KiB and 512 files per plugin). Each folder is
// submitted on its own at claude.ai/directory/manage. Skills that need their scripts are left out.
// Usage: node scripts/build-directory.js   (also run by `npm run catalog`)

const fs = require('fs');
const path = require('path');
const { REPO_ROOT, listSkills, listAgents, listCommands } = require('./lib/skills');
const { CLAUDE_TOOLS } = require('./lib/render');
const pkg = require('../package.json');

const OUT_DIR = path.join(REPO_ROOT, 'directory');
const LIMITS = { bytes: 500 * 1024, files: 512 };
// Room for README.md, plugin.json and LICENSE, which are written after the items are packed.
const RESERVE = { bytes: 24 * 1024, files: 3 };
// Small categories that read naturally together share a plugin.
const GROUP = { compliance: 'security' };
const BLURB = {
  coding: 'language and framework patterns, reviewers and build fixers',
  testing: 'test-first work, test design, end-to-end and acceptance testing',
  security: 'security review, threat modelling and compliance',
  integrations: 'Jira, Confluence, Trello, Bitbucket, payments and other third-party APIs',
  devops: 'git, CI, containers, cloud and release work',
  data: 'data pipelines, databases, analytics and ML',
  ai: 'LLM apps, agents, prompts and evals',
  docs: 'technical writing, diagrams and documentation',
  business: 'product, marketing, sales and operations',
  meta: 'skill authoring and working with coding agents',
};

const q = (s) => JSON.stringify(String(s).replace(/\s+/g, ' ').trim());

function frontmatter(fields) {
  const lines = [];
  for (const [k, v] of Object.entries(fields)) {
    if (v === undefined || v === null || v === '') continue;
    if (typeof v === 'object') {
      lines.push(`${k}:`);
      for (const [k2, v2] of Object.entries(v)) if (v2 !== undefined) lines.push(`  ${k2}: ${q(v2)}`);
    } else lines.push(`${k}: ${q(v)}`);
  }
  return `---\n${lines.join('\n')}\n---\n\n`;
}

// Windows checkouts can have CRLF line endings; the build is byte-identical everywhere.
const lf = (text) => text.replace(/\r\n/g, '\n');
const body = (item) => lf(item.body).replace(/^\s*\n/, '');

function skillFiles(s) {
  const files = {
    [`skills/${s.dir}/SKILL.md`]: frontmatter({
      name: s.dir,
      description: s.description,
      license: s.data.license,
      compatibility: s.data.compatibility,
      metadata: { 'kete-loom/version': s.version, 'kete-loom/category': s.category },
    }) + body(s),
  };
  const walk = (dir, rel) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const r = `${rel}/${e.name}`;
      if (e.isDirectory()) {
        if (!(rel === '' && (e.name === 'evals' || e.name === 'scripts'))) walk(path.join(dir, e.name), r);
      } else if (r !== '/SKILL.md') {
        if (!e.name.endsWith('.md')) throw new Error(`${s.dir}${r}: only Markdown can ship to the directory`);
        files[`skills/${s.dir}${r}`] = lf(fs.readFileSync(path.join(dir, e.name), 'utf8'));
      }
    }
  };
  walk(s.path, '');
  return files;
}

const agentFiles = (a) => ({
  [`agents/${a.dir}.md`]: frontmatter({ name: a.dir, description: a.description, tools: a.tools && a.tools.flatMap((t) => CLAUDE_TOOLS[t]).join(', ') }) + body(a),
});
const commandFiles = (c) => ({ [`commands/${c.dir}.md`]: frontmatter({ description: c.description, 'argument-hint': c.argumentHint }) + body(c) });

const size = (files) => Object.values(files).reduce((n, c) => n + Buffer.byteLength(c), 0);

function readme(name, group, items, scripted) {
  const list = (kind, title) => {
    const names = items.filter((i) => i.kind === kind).map((i) => (kind === 'command' ? `/${i.dir}` : i.dir));
    return names.length ? `**${title}:** ${names.join(', ')}\n\n` : '';
  };
  return `# ${name}

Part of [Kete Loom](${pkg.homepage}): curated, tested skills, subagents and slash commands for coding agents. This plugin holds the ${group} part of the library: ${BLURB[group] || group}.

${list('skill', 'Skills')}${list('agent', 'Agents')}${list('command', 'Commands')}This plugin is Markdown only: it runs no hooks or scripts and installs nothing. The full library, including the safety hooks and the skills that need their scripts (${scripted.join(', ')}), is installed as described at https://github.com/Kete-org/kete-loom#install.

Source: https://github.com/Kete-org/kete-loom. License: ${pkg.license}.
`;
}

function manifest(name, group) {
  return JSON.stringify({
    name,
    version: pkg.version,
    description: `Kete Loom ${group} pack: ${BLURB[group] || group}. Markdown skills, subagents and commands; no hooks or scripts.`,
    author: { name: 'Kete-org', email: 'support@ketecode.ai', url: pkg.homepage },
    homepage: pkg.homepage,
    repository: 'https://github.com/Kete-org/kete-loom',
    license: pkg.license,
    keywords: ['kete-loom', 'agent-skills', group],
  }, null, 2) + '\n';
}

// Returns [{ name, group, items, files }] without touching the disk.
function plan() {
  const skills = listSkills();
  const scripted = skills.filter((s) => fs.existsSync(path.join(s.path, 'scripts'))).map((s) => s.dir);
  const units = [
    ...skills.filter((s) => !scripted.includes(s.dir)).map((s) => ({ item: s, files: skillFiles(s) })),
    ...listAgents().map((a) => ({ item: a, files: agentFiles(a) })),
    ...listCommands().map((c) => ({ item: c, files: commandFiles(c) })),
  ];
  const groups = new Map();
  for (const u of units) {
    const g = GROUP[u.item.category] || u.item.category;
    if (!g) throw new Error(`${u.item.kind} ${u.item.dir} has no kete-loom/category`);
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push(u);
  }
  const license = lf(fs.readFileSync(path.join(REPO_ROOT, 'LICENSE'), 'utf8'));
  const plugins = [];
  for (const g of [...groups.keys()].sort()) {
    const parts = [[]];
    for (const u of groups.get(g)) {
      const cur = parts[parts.length - 1];
      const files = cur.reduce((n, x) => n + Object.keys(x.files).length, 0) + Object.keys(u.files).length;
      const bytes = cur.reduce((n, x) => n + size(x.files), 0) + size(u.files);
      if (cur.length && (bytes > LIMITS.bytes - RESERVE.bytes || files > LIMITS.files - RESERVE.files)) parts.push([u]);
      else cur.push(u);
    }
    parts.forEach((part, i) => {
      const name = `kete-loom-${g}${i ? `-${i + 1}` : ''}`;
      const items = part.map((u) => u.item);
      const files = Object.assign({}, ...part.map((u) => u.files));
      files['README.md'] = readme(name, g, items, scripted);
      files['.claude-plugin/plugin.json'] = manifest(name, g);
      files.LICENSE = license;
      if (size(files) > LIMITS.bytes || Object.keys(files).length > LIMITS.files) throw new Error(`${name} is over the directory limits`);
      plugins.push({ name, group: g, items, files });
    });
  }
  return plugins;
}

function write(plugins, outDir = OUT_DIR) {
  fs.rmSync(outDir, { recursive: true, force: true });
  for (const p of plugins) {
    for (const [rel, content] of Object.entries(p.files)) {
      const file = path.join(outDir, p.name, rel);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, content);
    }
  }
}

if (require.main === module) {
  const plugins = plan();
  write(plugins);
  for (const p of plugins) console.log(`directory/${p.name}  ${Object.keys(p.files).length} files, ${Math.round(size(p.files) / 1024)} KiB`);
}

module.exports = { plan, write, LIMITS, OUT_DIR };
