#!/usr/bin/env node
'use strict';

// Builds directory/: Kete Loom split into Markdown-only Claude Code plugins, one per category, that fit
// Anthropic's plugin directory limits for organisations that aren't Verified (no hooks, scripts, bin/
// or package files; plain quoted frontmatter; at most 500 KiB and 512 files per plugin, packed to 320 KiB). Each folder is
// submitted on its own at claude.ai/directory/manage. Skills that need their scripts are left out.
// Usage: node scripts/build-directory.js   (also run by `npm run catalog`)

const fs = require('fs');
const path = require('path');
const { REPO_ROOT, listSkills, listAgents, listCommands } = require('./lib/skills');
const { CLAUDE_TOOLS } = require('./lib/render');
const pkg = require('../package.json');

const OUT_DIR = path.join(REPO_ROOT, 'directory');
// The directory allows 500 KiB, but its scan refused a 473 KiB plugin as "Too much text to check" and passed a
// 310 KiB one, so plugins are packed to 320 KiB of text.
const LIMITS = { bytes: 320 * 1024, files: 512 };
// Room for README.md, plugin.json and LICENSE, which are written after the items are packed. No icon: the directory
// scan refuses images in a plugin with no live version, and the portal keeps the icon it imported at submission.
const RESERVE = { bytes: 8 * 1024, files: 3 };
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

// Flat, quoted key: value lines only: the directory reads nested blocks such as metadata differently
// from Claude Code, so version and category stay out of the directory copies.
function frontmatter(fields) {
  const lines = Object.entries(fields).filter(([, v]) => v !== undefined && v !== null && v !== '').map(([k, v]) => `${k}: ${q(v)}`);
  return `---\n${lines.join('\n')}\n---\n\n`;
}

// The directory refuses examples that read a secret from the user's shell ($JIRA_API_TOKEN) and suggests a
// fake value instead. process.env in code examples stays: it is the right pattern for the reader's own code.
const SECRET_NAME = /(^|_)(TOKEN|KEY|SECRET|PASSWORD|AUTH|PAT|CREDENTIALS?)(_|$)/;
const placeholders = (text) => text.replace(/\$\{?([A-Z][A-Z0-9_]*)\}?/g, (m, name) => (SECRET_NAME.test(name) ? `YOUR_${name}` : m));

// Sections a source item marks with <!-- directory:omit-start --> ... <!-- directory:omit-end --> (for
// example a local MCP server, which the directory refuses from unverified publishers) stay out of the copy.
const omit = (text) => text.replace(/<!-- directory:omit-start[^>]*-->[\s\S]*?<!-- directory:omit-end -->\n?/g, '');

// The directory refuses text that sends people to an MCP server the plugin doesn't declare, so each plugin
// declares the catalogue's remote servers its text uses, and repo paths like `mcp/atlassian.json` are reworded.
const REMOTE_MCP = fs.readdirSync(path.join(REPO_ROOT, 'mcp')).sort()
  .map((f) => JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'mcp', f), 'utf8')))
  .filter((s) => s.transport === 'http');
const usedServers = (text) => REMOTE_MCP.filter((s) => text.includes(s.url) || text.includes(`mcp/${s.name}.json`));
const mcpRefs = (text) => text.replace(/`?mcp\/([a-z0-9-]+)\.json`?/g, '`$1`, declared by this plugin');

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

// Images don't count towards the directory's 500 KiB text limit.
const size = (files) => Object.values(files).filter((c) => typeof c === 'string').reduce((n, c) => n + Buffer.byteLength(c), 0);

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

function manifest(name, group, servers) {
  return JSON.stringify({
    name,
    version: pkg.version,
    description: `Kete Loom ${group} pack: ${BLURB[group] || group}. Markdown skills, subagents and commands; no hooks or scripts.`,
    author: { name: 'ketecode', email: 'support@ketecode.ai', url: pkg.homepage },
    homepage: pkg.homepage,
    repository: 'https://github.com/Kete-org/kete-loom',
    documentationUrl: 'https://github.com/Kete-org/kete-loom#readme',
    supportUrl: 'https://github.com/Kete-org/kete-loom/issues',
    privacyPolicyUrl: `${pkg.homepage}/privacy`,
    termsOfServiceUrl: `${pkg.homepage}/terms`,
    license: pkg.license,
    keywords: ['kete-loom', 'agent-skills', group],
    mcpServers: servers.length ? Object.fromEntries(servers.map((sv) => [sv.name, { type: 'http', url: sv.url }])) : undefined,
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
  const pack = (us) => {
    const parts = [[]];
    for (const u of us) {
      const cur = parts[parts.length - 1];
      const files = cur.reduce((n, x) => n + Object.keys(x.files).length, 0) + Object.keys(u.files).length;
      const bytes = cur.reduce((n, x) => n + size(x.files), 0) + size(u.files);
      if (cur.length && (bytes > LIMITS.bytes - RESERVE.bytes || files > LIMITS.files - RESERVE.files)) parts.push([u]);
      else cur.push(u);
    }
    return parts;
  };
  for (const g of [...groups.keys()].sort()) {
    const units = groups.get(g);
    let named = [[`kete-loom-${g}`, units]];
    // A category too big for one plugin is split by contents: its agents and commands go in kete-loom-<category>-agents,
    // and its skills are split alphabetically, later parts named by their letter range (kete-loom-coding-r-z).
    if (pack(units).length > 1) {
      const skillParts = pack(units.filter((u) => u.item.kind === 'skill'));
      const letter = (u) => u.item.dir[0];
      named = skillParts.map((part, i) => [i ? `kete-loom-${g}-${letter(part[0])}-${i === skillParts.length - 1 ? 'z' : letter(part[part.length - 1])}` : `kete-loom-${g}`, part]);
      const rest = units.filter((u) => u.item.kind !== 'skill');
      if (rest.length) named.push([`kete-loom-${g}-agents`, rest]);
    }
    named.forEach(([name, part]) => {
      const items = part.map((u) => u.item);
      const files = Object.assign({}, ...part.map((u) => u.files));
      for (const rel of Object.keys(files)) files[rel] = omit(files[rel]);
      const servers = usedServers(Object.values(files).join('\n'));
      for (const rel of Object.keys(files)) files[rel] = placeholders(mcpRefs(files[rel]));
      files['README.md'] = readme(name, g, items, scripted);
      files['.claude-plugin/plugin.json'] = manifest(name, g, servers);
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

module.exports = { plan, write, placeholders, LIMITS, OUT_DIR };
