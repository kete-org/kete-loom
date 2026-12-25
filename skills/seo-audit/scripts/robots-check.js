#!/usr/bin/env node
'use strict';

// Says which search, user-request and training bots a robots.txt lets in, following RFC 9309:
// shared and repeated groups, any letter case, longest rule wins, allow wins a tie.
// Usage: node robots-check.js <robots.txt|-> [--path /some/page]... [--json]
// Exit: 0 no search bot blocked, 1 a search bot is blocked, 2 bad arguments or not a robots.txt. Read-only, offline.

const fs = require('fs');

// What each operator says the bot is for; sources and check date are in references/ai-search.md.
const BOTS = [
  { bot: 'Googlebot', purpose: 'search', feeds: 'Google Search, AI Overviews, AI Mode' },
  { bot: 'bingbot', purpose: 'search', feeds: 'Bing, Copilot' },
  { bot: 'OAI-SearchBot', purpose: 'search', feeds: 'ChatGPT search' },
  { bot: 'Claude-SearchBot', purpose: 'search', feeds: 'Claude search' },
  { bot: 'PerplexityBot', purpose: 'search', feeds: 'Perplexity' },
  { bot: 'ChatGPT-User', purpose: 'user', feeds: 'pages a ChatGPT user asks for; robots.txt may not apply' },
  { bot: 'Claude-User', purpose: 'user', feeds: 'pages a Claude user asks for' },
  { bot: 'Perplexity-User', purpose: 'user', feeds: 'pages a Perplexity user asks for; generally ignores robots.txt' },
  { bot: 'GPTBot', purpose: 'training', feeds: 'OpenAI model training' },
  { bot: 'ClaudeBot', purpose: 'training', feeds: 'Anthropic model training' },
  { bot: 'Google-Extended', purpose: 'training', feeds: 'Gemini training and grounding outside Search' },
  { bot: 'CCBot', purpose: 'training', feeds: 'Common Crawl' },
  { bot: 'Applebot-Extended', purpose: 'training', feeds: 'Apple model training' },
];

// Compared as RFC 9309 says: other characters percent-encoded, needless escapes undone. Lone surrogates can't be encoded.
const encode = (s) => s
  .replace(/[\ud800-\udfff]/gu, '')
  .replace(/[^\x00-\x7f]+/g, encodeURIComponent)
  .replace(/%([0-9a-f]{2})/gi, (m, hex) => {
    const c = String.fromCharCode(parseInt(hex, 16));
    return /[A-Za-z0-9\-._~]/.test(c) ? c : m.toUpperCase();
  });

function compile(value) {
  const pattern = encode(value);
  const anchored = pattern.endsWith('$');
  const parts = (anchored ? pattern.slice(0, -1) : pattern).split('*').map((p) => p.replace(/\$/g, '%24'));
  return { anchored, parts, size: pattern.length };
}

// Walks the parts between wildcards instead of building a regular expression, which a hostile file could make very slow.
function matches({ anchored, parts }, path) {
  if (!path.startsWith(parts[0])) return false;
  if (parts.length === 1) return !anchored || path === parts[0];
  let at = parts[0].length;
  const last = anchored ? parts[parts.length - 1] : '';
  for (const part of parts.slice(1, anchored ? -1 : undefined)) {
    const found = path.indexOf(part, at);
    if (found < 0) return false;
    at = found + part.length;
  }
  return !anchored || (path.endsWith(last) && path.length - last.length >= at);
}

function parseRobots(text) {
  const groups = [];
  const sitemaps = [];
  let group = null;
  let naming = false;
  text.replace(/^\ufeff/, '').split(/\r\n|\r|\n/).forEach((raw, i) => {
    const line = raw.replace(/#.*/, '').trim();
    const at = line.indexOf(':');
    if (at < 1) return;
    const key = line.slice(0, at).trim().toLowerCase();
    const value = line.slice(at + 1).trim();
    if (key === 'user-agent') {
      if (!naming) groups.push((group = { agents: [], rules: [], delay: null }));
      naming = true;
      group.agents.push(value === '*' ? '*' : (value.match(/^[a-z_-]+/i) || [''])[0].toLowerCase());
    } else if (key === 'allow' || key === 'disallow') {
      naming = false;
      if (group && value) group.rules.push({ allow: key === 'allow', pattern: value, line: i + 1, ...compile(value) });
    } else if (key === 'crawl-delay' && group) group.delay = Number(value) || null;
    else if (key === 'sitemap') sitemaps.push(value);
  });
  return { groups, sitemaps, cloudflareManaged: /# begin cloudflare managed content/i.test(text) };
}

// A web page or a firewall's "Access denied" is not a robots.txt that allows everything.
function isRobots(text) {
  const lines = text.replace(/^\ufeff/, '').split(/\r\n|\r|\n/).map((l) => l.replace(/#.*/, '').trim()).filter(Boolean);
  return !lines.length || lines.some((l) => /^(?:user-agent|allow|disallow|sitemap|crawl-delay|content-signal|host|clean-param|noindex|request-rate)\s*:/i.test(l));
}

function groupsFor(robots, bot) {
  const named = robots.groups.filter((g) => g.agents.includes(bot.toLowerCase()));
  return named.length ? named : robots.groups.filter((g) => g.agents.includes('*'));
}

function decide(robots, bot, path) {
  const target = encode(path).replace(/\*/g, '%2A').replace(/\$/g, '%24');
  if (target === '/robots.txt') return { allowed: true, rule: null };
  let best = null;
  for (const { rules } of groupsFor(robots, bot)) {
    for (const rule of rules) {
      if (best && (rule.size < best.size || (rule.size === best.size && !rule.allow))) continue;
      if (matches(rule, target)) best = rule;
    }
  }
  return { allowed: !best || best.allow, rule: best };
}

// Stands for every page the file doesn't mention, so "Disallow: /" with "Allow: /$" isn't reported as open.
// The path is a control character, which no real rule names.
const ANY_PAGE = '/\x01';

function review(robots, paths) {
  const checked = paths.length ? paths : ['/', ANY_PAGE];
  const bots = BOTS.map((b) => {
    const blocked = checked.map((p) => ({ path: p, ...decide(robots, b.bot, p) })).filter((d) => !d.allowed);
    const limited = !paths.length && groupsFor(robots, b.bot).some((g) => g.rules.some((r) => !r.allow));
    return { ...b, access: blocked.length ? 'blocked' : limited ? 'partly' : 'allowed', because: blocked.map((d) => ({ path: d.path === ANY_PAGE ? 'any other page' : d.path, line: d.rule.line, rule: `Disallow: ${d.rule.pattern}` })) };
  });
  return { bots, searchBlocked: bots.filter((b) => b.purpose === 'search' && b.access === 'blocked').map((b) => b.bot), sitemaps: robots.sitemaps, cloudflareManaged: robots.cloudflareManaged };
}

function render(r) {
  const out = [];
  for (const [purpose, title] of [['search', 'SEARCH (blocking one removes you from that search)'], ['user', 'USER REQUESTS'], ['training', 'TRAINING (a choice; blocking these does not remove you from search)']]) {
    out.push(title);
    for (const b of r.bots.filter((x) => x.purpose === purpose)) out.push(`  ${b.access.padEnd(8)} ${b.bot.padEnd(18)} ${b.feeds}${b.because.map((d) => `\n           ${d.path}: line ${d.line}, ${d.rule}`).join('')}`);
  }
  if (r.cloudflareManaged) out.push('NOTE  Part of this file is added by Cloudflare. It will not be in the file on the server; change it in the Cloudflare dashboard.');
  return out.join('\n');
}

function main(argv) {
  const paths = [];
  let json = false;
  let file = null;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--json') json = true;
    else if (argv[i] === '--path' && (argv[i + 1] || '').startsWith('/')) paths.push(argv[++i]);
    else if (file === null && (argv[i] === '-' || !argv[i].startsWith('-'))) file = argv[i];
    else return fail(`unexpected argument: ${argv[i]}`);
  }
  if (file === null) return fail('usage: node robots-check.js <robots.txt|-> [--path /some/page]... [--json]');
  let text;
  try {
    text = fs.readFileSync(file === '-' ? 0 : file, 'utf8');
  } catch (err) {
    return fail(err.message);
  }
  if (!isRobots(text)) return fail('this is not a robots.txt; check the URL and its status code');
  const result = review(parseRobots(text), paths);
  console.log(json ? JSON.stringify(result, null, 2) : render(result));
  return result.searchBlocked.length ? 1 : 0;
}

function fail(message) {
  console.error(`robots-check: ${message}`);
  return 2;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));

module.exports = { isRobots, parseRobots, decide, review, groupsFor };
