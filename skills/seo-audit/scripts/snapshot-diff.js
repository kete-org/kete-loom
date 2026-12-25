#!/usr/bin/env node
'use strict';

// Compares two site-snapshot.js files: what is fixed, still open, new, or could not be checked again.
// A problem counts as fixed only if the later run read that page and did not find it.
// Usage: node snapshot-diff.js <before.json> <after.json> [--expect <finding-id>]... [--json]
// Exit: 0 no new high or medium problem, no high one seen for the first time, and every --expect fixed, 1 otherwise, 2 unusable or unrelated files. Read-only.

const fs = require('fs');

const ABOUT_THE_ANSWER = /^(?:redirect-|server-error|start-page-error|no-answer|refused-this-tool)/;

function load(file) {
  const s = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (s.format !== 'kete-seo-snapshot' || s.version !== 1 || !Array.isArray(s.findings) || !Array.isArray(s.pages)) throw new Error(`${file} is not a snapshot from site-snapshot.js`);
  return s;
}

function view(snap) {
  const pages = new Map(snap.pages.map((p) => [p.url, p]));
  const page = (url) => pages.get(url);
  const read = (url) => page(url)?.status === 200 && page(url).html && !page(url).truncated;
  const hidden = (url) => read(url) && (page(url).noindex || (page(url).canonicals.length === 1 && page(url).canonicals[0] !== url));
  // Pages kept out of search are not checked for content, so silence about them proves nothing.
  const judged = (url) => read(url) && !hidden(url);
  const works = (url) => {
    const seen = new Set();
    while (page(url)?.redirectsTo && !seen.has(url)) {
      seen.add(url);
      url = page(url).redirectsTo;
    }
    return page(url)?.status === 200;
  };
  return { page, read, hidden, judged, works };
}

// True only when the later run read everything that could still show the problem.
function rechecked(f, before, { robots, sitemap }, { page, read, hidden, judged, works }) {
  if (/^(?:robots-(?:server-error|refused|is-a-page)|search-bot-blocked)$/.test(f.id)) return robots.known;
  if (f.id.startsWith('sitemap-')) {
    if (!robots.known) return false;
    if (f.id === 'sitemap-missing') return sitemap.read;
    if (!sitemap.whole) return false;
    if (!f.id.startsWith('sitemap-lists-')) return true;
    // A sitemap that robots.txt no longer names may still be read by search engines.
    if (!sitemap.urls.includes(f.url) && (before.sitemap.files || []).every((file) => sitemap.files.includes(file))) return true;
    if (f.id === 'sitemap-lists-blocked') return sitemap.urls.includes(f.url);
    if (f.id === 'sitemap-lists-noindex') return read(f.url) && !page(f.url).unclearHeader;
    return f.id === 'sitemap-lists-noncanonical' ? read(f.url) : works(f.url);
  }
  if (f.id === 'broken-link') return f.from.every((url) => read(url) && !page(url).linksCut) && f.links.every((url) => works(url) || !f.from.some((from) => page(from).links.includes(url)));
  if (ABOUT_THE_ANSWER.test(f.id)) return works(f.url);
  if (/^(?:canonical-elsewhere|canonical-conflict|robots-header-unclear)$/.test(f.id)) return read(f.url);
  if (f.id === 'noindex') return read(f.url) && !page(f.url).unclearHeader;
  if (f.id === 'nosnippet') return judged(f.url) && !page(f.url).unclearHeader;
  if (f.id === 'title-duplicate') {
    // Taking one of the pages out of search, or redirecting it, is a proper fix as long as one is left.
    const urls = [f.url, ...f.others];
    return urls.some(judged) && urls.every((url) => judged(url) || hidden(url) || (page(url)?.redirectsTo && works(url)));
  }
  return judged(f.url);
}

// A problem the first run had no chance to see may have been there all along.
function couldHaveSeen(f, before, { page, read, judged }) {
  if (f.id === 'broken-link') return f.from.some(read) && !f.links.some((url) => before.unread.includes(url) || before.skipped.includes(url));
  if (f.id === 'title-duplicate') return judged(f.url) && f.others.some(judged);
  if (f.id === 'search-bot-blocked') return before.robots.known;
  if (f.id.startsWith('robots-') && f.id !== 'robots-header-unclear') return true;
  if (f.id.startsWith('sitemap-lists-') && f.id !== 'sitemap-lists-blocked') return Boolean(page(f.url)) || (before.sitemap.whole && !before.sitemap.urls.includes(f.url));
  if (f.id.startsWith('sitemap-')) return before.sitemap.read || Boolean(before.sitemap.unreadable?.length);
  if (ABOUT_THE_ANSWER.test(f.id)) return Boolean(page(f.url));
  if (/^(?:noindex|canonical-elsewhere|canonical-conflict|robots-header-unclear)$/.test(f.id)) return read(f.url);
  return judged(f.url);
}

function diff(before, after) {
  const key = (f) => [f.id, f.url, f.bot].join(' ');
  const [then, now] = [view(before), view(after)];
  const rank = { low: 0, medium: 1, high: 2 };
  const was = new Map(before.findings.map((f) => [key(f), rank[f.severity]]));
  const known = (f) => was.has(key(f)) && was.get(key(f)) >= rank[f.severity];
  const is = new Set(after.findings.map(key));
  const out = { origin: after.origin, before: before.at, after: after.at, fixed: [], open: after.findings.filter(known), new: [], firstSeen: [], unverified: [] };
  for (const f of before.findings) if (!is.has(key(f))) out[rechecked(f, before, after, now) ? 'fixed' : 'unverified'].push(f);
  for (const f of after.findings) if (!known(f)) out[was.has(key(f)) || couldHaveSeen(f, before, then) ? 'new' : 'firstSeen'].push(f);
  return out;
}

function main(argv) {
  const files = [];
  const expect = [];
  let json = false;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--json') json = true;
    else if (argv[i] === '--expect' && argv[i + 1]) expect.push(argv[++i]);
    else if (!argv[i].startsWith('-')) files.push(argv[i]);
    else return fail(`unexpected argument: ${argv[i]}`);
  }
  if (files.length !== 2) return fail('usage: node snapshot-diff.js <before.json> <after.json> [--expect <finding-id>]... [--json]');
  let before;
  let after;
  try {
    [before, after] = files.map(load);
  } catch (err) {
    return fail(err.message);
  }
  if (before.origin !== after.origin) return fail(`different sites: ${before.origin} and ${after.origin}`);
  for (const id of expect) if (!before.findings.some((f) => f.id === id)) return fail(`--expect ${id}: the first snapshot has no such finding`);
  const d = diff(before, after);
  d.notFixed = expect.filter((id) => [...d.open, ...d.new, ...d.firstSeen, ...d.unverified].some((f) => f.id === id));
  if (json) console.log(JSON.stringify(d, null, 2));
  else {
    console.log(`${d.origin}: ${d.before} to ${d.after}`);
    for (const [k, title] of [['new', 'NEW'], ['open', 'STILL OPEN'], ['unverified', 'NOT CHECKED AGAIN (not fixed as far as we know)'], ['firstSeen', 'SEEN FOR THE FIRST TIME (the first run could not check these, so they may be old)'], ['fixed', 'FIXED']]) {
      if (d[k].length) console.log([`\n${title} (${d[k].length})`, ...d[k].map((f) => `  ${f.severity} ${f.id}${f.bot ? ` ${f.bot}` : ''}  ${f.url}`)].join('\n'));
    }
    if (!after.complete) console.log('\nThe second run did not read the whole site, so the same problem may exist on pages it missed.');
    if (d.notFixed.length) console.log(`\nExpected to be fixed, but not: ${d.notFixed.join(', ')}`);
  }
  return d.new.some((f) => f.severity !== 'low') || d.firstSeen.some((f) => f.severity === 'high') || d.notFixed.length ? 1 : 0;
}

function fail(message) {
  console.error(`snapshot-diff: ${message}`);
  return 2;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));
