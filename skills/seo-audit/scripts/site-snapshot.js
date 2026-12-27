#!/usr/bin/env node
'use strict';

// Reads a site the way a crawler without JavaScript does, and records what it found as findings with fixed ids,
// so a later run can be compared with snapshot-diff.js. GET requests to one site only, one at a time,
// obeying robots.txt; redirects, links and sitemaps that leave the site are noted and never followed.
// Usage: node site-snapshot.js <url> [--max 25] [--delay 500] [--out snapshot.json] [--json]
// Exit: 0 no high finding, 1 a high finding, 2 bad arguments or the site could not be read. Writes only --out, never over an existing file.

const fs = require('fs');
const zlib = require('zlib');
const { isRobots, parseRobots, decide, review, groupsFor } = require('./robots-check.js');

const AGENT = 'kete-loom-seo-audit';
const MAX_PAGES = 300;
const PAGE_BYTES = 3e6;
const SITEMAP_BYTES = 5e7;
const MAX_SITEMAPS = 20;
const MAX_SITEMAP_URLS = 5000;
const MAX_LINKS = 20000;
const MAX_PAGE_LINKS = 2000;
const MAX_CRAWL_DELAY = 60;
const TIMEOUT = 15000;
const REFUSED = new Set([401, 403, 429]);
// Less visible text than this, on a page that loads scripts, usually means the content arrives with JavaScript.
const LITTLE_TEXT = 200;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function get(url, limit, wanted = /./) {
  try {
    const res = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT), headers: { 'user-agent': `${AGENT}/1.0`, accept: '*/*' } });
    const type = res.headers.get('content-type') || '';
    const chunks = [];
    let size = 0;
    let truncated = false;
    if (res.body && res.status === 200 && wanted.test(type)) {
      for await (const chunk of res.body) {
        chunks.push(chunk);
        size += chunk.length;
        if (size > limit) {
          truncated = true;
          break;
        }
      }
    } else await res.body?.cancel();
    return { status: res.status, headers: res.headers, type, body: Buffer.concat(chunks), truncated };
  } catch (err) {
    return { status: null, error: (err.cause && (err.cause.code || err.cause.message)) || err.name, body: Buffer.alloc(0) };
  }
}

function decodeBody(res) {
  const charset = (res.type.match(/charset=["']?([\w-]+)/i) || [])[1] || (res.body.subarray(0, 1024).toString('latin1').match(/<meta[^>]{0,200}charset=["']?([\w-]+)/i) || [])[1] || 'utf-8';
  try {
    return new TextDecoder(charset).decode(res.body);
  } catch {
    return res.body.toString('utf8');
  }
}

const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const entities = (s) => s.replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|(amp|lt|gt|quot|apos|nbsp));/gi, (m, dec, hex, name) => {
  if (name) return NAMED[name.toLowerCase()];
  const code = dec ? Number(dec) : parseInt(hex, 16);
  return code <= 0x10ffff ? String.fromCodePoint(code) : m;
});

function attributes(raw) {
  const out = {};
  for (const m of raw.matchAll(/([^\s"'=<>/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>][^\s>]*)))?/g)) {
    const name = m[1].toLowerCase();
    if (!(name in out)) out[name] = entities(m[2] ?? m[3] ?? m[4] ?? '');
  }
  return out;
}

// One pass over the source. Each character is read once, so broken or hostile markup cannot make it slow.
function parseHtml(html) {
  const page = { title: null, h1: [], metas: [], links: [], anchors: [], images: [], jsonLd: [], lang: null, base: null, scripts: 0, text: '' };
  const text = [];
  const hidden = { svg: 0, template: 0 };
  let h1 = null;
  const endH1 = () => {
    if (h1) page.h1.push(clean(h1.join('')));
    h1 = null;
  };
  let i = 0;
  while (i < html.length) {
    const lt = html.indexOf('<', i);
    const chunk = html.slice(i, lt < 0 ? html.length : lt);
    if (chunk && !hidden.svg && !hidden.template) {
      text.push(chunk);
      if (h1) h1.push(chunk);
    }
    if (lt < 0) break;
    if (html.startsWith('<!--', lt)) {
      const short = html.slice(lt + 4, lt + 6).match(/^-?>/);
      const end = /--!?>/g;
      end.lastIndex = lt + 4;
      if (!short && !end.exec(html)) break;
      i = short ? lt + 4 + short[0].length : end.lastIndex;
      continue;
    }
    if (html[lt + 1] === '!' || html[lt + 1] === '?') {
      const end = html.indexOf('>', lt);
      if (end < 0) break;
      i = end + 1;
      continue;
    }
    const closing = html[lt + 1] === '/';
    const name = (html.slice(lt + (closing ? 2 : 1), lt + 40).match(/^[a-z][a-z0-9-]*/i) || [''])[0].toLowerCase();
    if (!name && !closing) {
      i = lt + 1;
      continue;
    }
    let end = lt + 1;
    // As in a browser, a quote only opens a value right after "name="; anywhere else it is just a character.
    for (let quote = null, at = 'name'; end < html.length; end++) {
      const c = html[end];
      if (quote) {
        if (c === quote) [quote, at] = [null, 'name'];
      } else if (c === '>') break;
      else if (/\s/.test(c)) at = at === 'equals' ? at : 'name';
      else if (at === 'equals') {
        if (c === '"' || c === "'") quote = c;
        else at = 'value';
      } else if (at === 'name' && c === '=') at = 'equals';
    }
    i = end + 1;
    text.push(' ');
    if (closing) {
      if (name in hidden && hidden[name]) hidden[name]--;
      if (/^h[1-6]$/.test(name)) endH1();
      continue;
    }
    const a = attributes(html.slice(lt + 1 + name.length, end));
    if (name in hidden && html[end - 1] !== '/') hidden[name]++;
    if (hidden.svg && html[end - 1] === '/') continue;
    if (name === 'script' || name === 'style' || name === 'title' || name === 'textarea') {
      const close = new RegExp(`</${name}`, 'gi');
      close.lastIndex = i;
      const m = close.exec(html);
      const content = html.slice(i, m ? m.index : html.length);
      i = m ? m.index : html.length;
      if (name === 'title' && page.title === null && !hidden.svg) page.title = clean(content);
      if (name === 'script') {
        if (/^application\/ld\+json/i.test(a.type || '')) page.jsonLd.push(content);
        else page.scripts++;
      }
      continue;
    }
    if (hidden.template) continue;
    if (name === 'html') page.lang = a.lang || null;
    else if (name === 'base' && page.base === null) page.base = a.href || null;
    else if (name === 'meta') page.metas.push(a);
    else if (name === 'link') page.links.push(a);
    else if (name === 'a' && a.href !== undefined) page.anchors.push(a);
    else if (/^h[1-6]$/.test(name)) {
      endH1();
      if (name === 'h1') h1 = [];
    }
    else if (name === 'img') {
      page.images.push(a);
      if (h1 && a.alt) h1.push(a.alt);
    }
  }
  endH1();
  page.text = clean(text.join(''));
  return page;
}
const clean = (s) => entities(s).replace(/\s+/g, ' ').trim();

// "noindex, googlebot: nosnippet": a prefix applies to that bot from there on.
function robotsDirectives(metas, header) {
  const found = new Set();
  // Two headers arrive joined by a comma, so "bingbot: noarchive, noindex" may be one rule for bingbot or a second one for everybody.
  let unclear = false;
  const add = (value, bot) => {
    let who = bot;
    for (let part of value.toLowerCase().split(',')) {
      part = part.trim();
      const m = part.match(/^([a-z][a-z0-9_-]*)\s*:\s*(.*)$/);
      if (m && !/^(?:max-|unavailable_after)/.test(m[1])) [who, part] = [m[1], m[2]];
      if (who === 'robots' || who === 'googlebot') found.add(part.replace(/\s/g, ''));
      else if (/^(?:max-snippet:\s*0|noindex|none|nosnippet)$/.test(part) && !(m && who === m[1])) unclear = true;
    }
  };
  for (const m of metas) if (/^(?:robots|googlebot)$/i.test(m.name || '')) add(m.content || '', m.name.toLowerCase());
  if (header) add(header, 'robots');
  return { noindex: found.has('noindex') || found.has('none'), nosnippet: found.has('nosnippet') || found.has('max-snippet:0'), unclearHeader: unclear };
}

function jsonLd(blocks) {
  const types = [];
  let invalid = 0;
  for (const block of blocks) {
    try {
      const data = JSON.parse(block);
      for (const node of [data].flat().flatMap((n) => (n && Array.isArray(n['@graph']) ? n['@graph'] : [n]))) {
        if (node && node['@type']) types.push(...[node['@type']].flat().map(String));
      }
    } catch {
      invalid++;
    }
  }
  return { types, invalid };
}

function resolve(href, base) {
  try {
    const u = new URL(href, base);
    u.hash = '';
    for (const part of ['pathname', 'search']) u[part] = u[part].replace(/%[0-9a-f]{2}/gi, (m) => m.toUpperCase());
    return u;
  } catch {
    return null;
  }
}

function describe(url, res) {
  const record = { url, status: res.status };
  if (res.error) record.error = res.error;
  if (res.status >= 300 && res.status < 400) {
    const to = resolve(res.headers.get('location') || '', url);
    record.redirectsTo = res.headers.get('location') && to ? to.href : null;
  }
  if (res.status !== 200 || !/html/i.test(res.type)) return { record, links: [] };
  const doc = parseHtml(decodeBody(res));
  const base = (doc.base && resolve(doc.base, url)) || url;
  const meta = (name) => (doc.metas.find((m) => (m.name || '').toLowerCase() === name) || {}).content;
  const ld = jsonLd(doc.jsonLd);
  const inHeader = [...(res.headers.get('link') || '').matchAll(/<([^<>]*)>\s*;[^,<]*\brel\s*=\s*"?[^",<]*\bcanonical\b/gi)].map((m) => ({ rel: 'canonical', href: m[1] }));
  const canonicals = [...new Set([...inHeader, ...doc.links].filter((l) => /(?:^|\s)canonical(?:\s|$)/i.test(l.rel || '') && l.href).map((l) => (resolve(l.href, base) || {}).href).filter(Boolean))];
  Object.assign(record, {
    html: true,
    truncated: res.truncated,
    title: doc.title || null,
    description: (meta('description') || '').trim() || null,
    h1: doc.h1.filter(Boolean),
    canonicals,
    ...robotsDirectives(doc.metas, res.headers.get('x-robots-tag')),
    viewport: meta('viewport') !== undefined,
    lang: doc.lang,
    textLength: doc.text.length,
    scripts: doc.scripts,
    imagesWithoutAlt: doc.images.filter((i) => i.alt === undefined).length,
    jsonLdTypes: ld.types,
    jsonLdInvalid: ld.invalid,
  });
  const { origin } = new URL(url);
  // shortcut: a link with an undecoded named entity (&eacute;) is skipped, add the full entity table if such sites matter
  const targets = (anchors) => [...new Set(anchors.filter((a) => !/&[a-z]+\d*;/i.test(a.href)).map((a) => resolve(a.href, base)).filter((u) => u && u.origin === origin).map((u) => u.href))];
  const all = targets(doc.anchors);
  record.links = all.slice(0, MAX_PAGE_LINKS);
  record.linksCut = all.length > MAX_PAGE_LINKS;
  const links = targets(doc.anchors.filter((a) => !/\bnofollow\b/i.test(a.rel || '')));
  return { record, links };
}

async function readRobots(origin) {
  let url = `${origin}/robots.txt`;
  let res;
  for (let hop = 0; hop < 6; hop++) {
    res = await get(url, 512 * 1024);
    if (!(res.status >= 300 && res.status < 400)) break;
    const to = resolve(res.headers.get('location') || '', url);
    if (to && to.origin !== origin) return { elsewhere: to.href };
    if (!to) break;
    url = to.href;
  }
  const text = res.status === 200 ? res.body.toString('utf8') : '';
  const page = !isRobots(text);
  // Any other answer may be meant for this tool only, so it says nothing about what search bots get.
  const known = (res.status === 200 && !page) || res.status === 404 || res.status === 410;
  return { status: res.status, error: res.error, page, known, rules: parseRobots(page ? '' : text) };
}

async function readSitemaps(origin, rules, pause) {
  const listed = rules.sitemaps;
  const queue = [...new Set((listed.length ? listed : [`${origin}/sitemap.xml`]).map((u) => (resolve(u, origin) || {}).href).filter(Boolean))];
  const out = { read: false, whole: false, files: [], blocked: [], elsewhere: [], unreadable: [], urls: [], cut: false };
  const seen = new Set(queue);
  const urls = new Set();
  while (queue.length && !(out.cut && urls.size >= MAX_SITEMAP_URLS)) {
    const url = queue.shift();
    if (new URL(url).origin !== origin) {
      out.elsewhere.push(url);
      continue;
    }
    const { pathname, search } = new URL(url);
    if (!decide(rules, AGENT, pathname + search).allowed) {
      out.blocked.push(url);
      continue;
    }
    if (out.files.length + out.unreadable.length >= MAX_SITEMAPS) {
      out.cut = true;
      break;
    }
    await pause();
    const res = await get(url, SITEMAP_BYTES);
    let body = res.body;
    try {
      if (body[0] === 0x1f && body[1] === 0x8b) body = zlib.gunzipSync(body, { maxOutputLength: SITEMAP_BYTES });
    } catch {
      body = Buffer.alloc(0);
    }
    const xml = body.toString('utf8');
    const isText = /text\/plain/i.test(res.type || '') && /^\ufeff?\s*https?:\/\//i.test(xml);
    if (res.status !== 200 || !(isText || /<(?:\w+:)?(?:urlset|sitemapindex)\b/i.test(xml))) {
      out.unreadable.push({ url, status: res.status });
      continue;
    }
    out.read = true;
    out.files.push(url);
    if (res.truncated) out.cut = true;
    const index = /<(?:\w+:)?sitemapindex\b/i.test(xml);
    // image:loc and video:loc are files on the page, not pages.
    const texts = new Set(); // Reading an address is slow, so read a repeated one once.
    for (const m of xml.matchAll(isText ? /^\ufeff?[ \t]*(https?:\/\/\S+)/gim : /<(?:(?!image:|video:)\w+:)?loc>\s*(?:<!\[CDATA\[)?([^<]*)/gi)) {
      if (texts.has(m[1])) continue;
      texts.add(m[1]);
      const u = resolve(entities(m[1].replace(/\]\]>\s*$/, '').trim()), url);
      if (!u) continue;
      if (index) {
        if (seen.has(u.href)) continue;
        if (seen.size > MAX_SITEMAPS) {
          out.cut = true;
          break;
        }
        seen.add(u.href);
        queue.push(u.href);
      }
      else if (urls.size >= MAX_SITEMAP_URLS) {
        out.cut = true;
        break;
      } else urls.add(u.href);
    }
  }
  out.urls = [...urls];
  out.whole = out.read && !out.cut && !out.unreadable.length && !out.elsewhere.length && !out.blocked.length;
  return out;
}

async function crawl(start, { max, delay }) {
  const origin = start.origin;
  const robots = await readRobots(origin);
  if (robots.elsewhere) return { robots };
  const own = groupsFor(robots.rules, AGENT).map((g) => g.delay || 0);
  const asked = Math.max(0, ...own);
  if (asked * 1000 > delay) console.error(`site-snapshot: robots.txt asks for ${asked} s between requests; waiting ${Math.min(asked, MAX_CRAWL_DELAY)} s`);
  const wait = Math.max(delay, Math.min(asked, MAX_CRAWL_DELAY) * 1000);
  const pause = () => (wait ? sleep(wait) : null);
  const snap = { format: 'kete-seo-snapshot', version: 1, origin, start: start.href, at: new Date().toISOString(), max, complete: false, robots: { status: robots.status, known: robots.known, ...review(robots.rules, []) }, sitemap: { read: false, whole: false, urls: [] }, pages: [], skipped: [], unread: [], linksCut: false, findings: [] };
  if (!robots.known) Object.assign(snap.robots, { searchBlocked: [], bots: snap.robots.bots.map((b) => ({ ...b, access: 'unknown', because: [] })) });
  if (robots.error) return { snap, robots };
  // RFC 9309: a server error means "assume everything is disallowed". Google treats 429 the same way.
  if (robots.status >= 500 || robots.status === 429) return { snap, robots };
  snap.sitemap = await readSitemaps(origin, robots.rules, pause);

  const pages = new Map();
  const linkedFrom = new Map();
  const queued = new Set([start.href, ...snap.sitemap.urls]);
  const toFollow = new Set([start.href]);
  const skipped = new Set();
  // Taken in turn, so neither a big menu nor a big sitemap uses up the whole limit.
  const queues = [[start.href], [...snap.sitemap.urls]];
  let turn = 0;
  const add = (url, from, first) => {
    const u = new URL(url);
    if (u.origin !== origin) return;
    if (!queued.has(url)) {
      if (queued.size >= MAX_LINKS) {
        snap.linksCut = true;
        return;
      }
      queued.add(url);
    }
    if (from) linkedFrom.set(url, (linkedFrom.get(url) || new Set()).add(from));
    if (toFollow.has(url) && !first) return;
    toFollow.add(url);
    queues[0][first ? 'unshift' : 'push'](url);
  };
  while (pages.size < max && queues.some((q) => q.length)) {
    if (!queues[turn].length) turn = 1 - turn;
    const url = queues[turn].shift();
    if (pages.has(url) || skipped.has(url)) continue;
    const u = new URL(url);
    if (u.origin !== origin) continue;
    if (!decide(robots.rules, AGENT, u.pathname + u.search).allowed) {
      skipped.add(url);
      continue;
    }
    await pause();
    const { record, links } = describe(url, await get(url, PAGE_BYTES, /html/i));
    pages.set(url, record);
    if (record.redirectsTo) add(record.redirectsTo, null, true);
    else turn = 1 - turn;
    for (const link of links) add(link, url);
  }
  snap.pages = [...pages.values()];
  snap.skipped = [...skipped];
  snap.unread = [...new Set(queues.flat())].filter((u) => !pages.has(u) && !skipped.has(u) && new URL(u).origin === origin);
  const read = (p) => p.status !== null && p.status < 500 && !REFUSED.has(p.status) && !p.truncated;
  snap.complete = snap.pages.length > 0 && snap.pages.every(read) && !snap.unread.length && !snap.linksCut && (snap.sitemap.whole || (!robots.rules.sitemaps.length && snap.sitemap.unreadable.length === 1 && [404, 410].includes(snap.sitemap.unreadable[0].status)));
  return { snap, robots, pages, linkedFrom };
}

function findings({ snap, robots, pages, linkedFrom }) {
  const out = [];
  // "more" is what snapshot-diff.js needs to know whether the problem was really checked again.
  const add = (id, severity, url, detail, more) => out.push({ id, severity, url, detail, ...more });
  const robotsUrl = `${snap.origin}/robots.txt`;
  if (robots.status >= 500 || robots.status === 429) add('robots-server-error', 'high', robotsUrl, `answers ${robots.status}; if search bots get the same answer, they stop crawling the site. The site was not read`);
  else if (!robots.known && !robots.page) add('robots-refused', 'medium', robotsUrl, `answers ${robots.status} to this tool, so what search bots may read is unknown`);
  if (robots.page) add('robots-is-a-page', 'medium', robotsUrl, 'returns a web page or other text instead of rules, so what search bots may read is unknown');
  for (const b of snap.robots.bots.filter((x) => snap.robots.searchBlocked.includes(x.bot))) {
    const [{ path, line }] = b.because;
    add('search-bot-blocked', /^(?:Googlebot|bingbot)$/.test(b.bot) ? 'high' : 'medium', robotsUrl, `${b.bot} (${b.feeds}) may not read ${path === '/' ? 'the home page' : 'any page that is not allowed by name'}: line ${line}`, { bot: b.bot });
  }
  if (!pages) return out;

  const listed = new Set(snap.sitemap.urls);
  if (!snap.sitemap.read && !snap.sitemap.elsewhere.length && !snap.sitemap.blocked.length) add('sitemap-missing', 'low', `${snap.origin}/`, `no readable sitemap (${snap.sitemap.unreadable.map((s) => `${s.url}: ${s.status ?? 'no answer'}`).join(', ')})`);
  else for (const s of snap.sitemap.unreadable) add('sitemap-unreadable', 'medium', s.url, `answers ${s.status ?? 'nothing'} or is not a sitemap`);
  for (const url of listed) {
    const u = new URL(url);
    if (u.origin === snap.origin && !decide(robots.rules, 'Googlebot', u.pathname + u.search).allowed) add('sitemap-lists-blocked', 'high', url, 'in the sitemap, but robots.txt blocks Googlebot from it');
  }

  if (listed.size && ![...listed].some((u) => new URL(u).origin === snap.origin)) add('sitemap-other-host', 'medium', `${snap.origin}/`, `the sitemap lists only addresses on another host, such as ${snap.sitemap.urls[0]}`);

  const chain = (url) => {
    const seen = new Set();
    while (url && !seen.has(url)) {
      seen.add(url);
      url = pages.get(url)?.redirectsTo;
    }
    return { steps: [...seen], loop: url || null };
  };
  // A link to a redirect is also a link to where it ends.
  const links = new Map();
  for (const [url, from] of linkedFrom) {
    const { steps } = chain(url);
    const end = links.get(steps[steps.length - 1]) || { from: new Set(), links: new Set() };
    for (const f of from) end.from.add(f);
    end.links.add(url);
    links.set(steps[steps.length - 1], end);
  }
  const begin = chain(snap.start).steps.pop();

  const titles = new Map();
  for (const p of snap.pages) {
    const inSitemap = listed.has(p.url);
    const from = [...(links.get(p.url)?.from || [])];
    const linked = from.length ? `linked from ${from.slice(0, 3).join(', ')}${from.length > 3 ? ` and ${from.length - 3} more` : ''}` : '';
    if (p.status === null) add('no-answer', 'medium', p.url, `no answer (${p.error}); try again before reporting it`);
    else if (REFUSED.has(p.status)) add('refused-this-tool', 'medium', p.url, `answers ${p.status} to this tool. That does not show that search bots are refused: check the server or CDN logs, or URL Inspection in Search Console`);
    else if (p.status >= 500) add('server-error', 'high', p.url, `answers ${p.status}${linked && `; ${linked}`}`);
    else if (p.status >= 400) {
      if (inSitemap) add('sitemap-lists-error', 'medium', p.url, `in the sitemap, but answers ${p.status}`);
      if (p.url === begin) add('start-page-error', 'high', p.url, `the page the audit started from answers ${p.status}`);
      if (linked) add('broken-link', 'medium', p.url, `answers ${p.status}; ${linked}`, { from, links: [...links.get(p.url).links] });
    } else if (p.status >= 300) {
      if (inSitemap) add('sitemap-lists-redirect', 'medium', p.url, `in the sitemap, but redirects to ${p.redirectsTo}`);
      const { steps, loop } = chain(p.url);
      if (loop) add('redirect-loop', 'high', p.url, [...steps, loop].join(' -> '));
      else if (steps.length > 2) add('redirect-chain', 'low', p.url, steps.join(' -> '));
    }
    if (!p.html) continue;

    if (p.unclearHeader) add('robots-header-unclear', 'medium', p.url, 'the X-Robots-Tag header names a bot and also has noindex, none or nosnippet; look at the raw headers to see whether that is meant for every bot');
    const canonical = p.canonicals[0];
    const elsewhere = p.canonicals.length === 1 && canonical !== p.url;
    if (p.noindex) {
      if (inSitemap) add('sitemap-lists-noindex', 'high', p.url, 'in the sitemap, but marked noindex');
      add('noindex', p.url === begin ? 'high' : 'medium', p.url, 'marked noindex, so it stays out of search; correct only if that is intended');
    } else if (p.nosnippet) add('nosnippet', 'medium', p.url, 'marked nosnippet, so it cannot be used in Google AI features either');
    if (p.canonicals.length > 1) add('canonical-conflict', 'medium', p.url, `several canonicals: ${p.canonicals.join(', ')}`);
    else if (elsewhere) {
      add('canonical-elsewhere', new URL(canonical).origin === snap.origin ? 'low' : 'medium', p.url, `canonical is ${canonical}; correct only for a duplicate`);
      if (inSitemap) add('sitemap-lists-noncanonical', 'medium', p.url, `in the sitemap, but its canonical is ${canonical}`);
    }
    // A page that was cut off may have these further down; one that is not meant to be found does not need them.
    if (p.truncated || p.noindex || elsewhere) continue;
    if (!p.canonicals.length) add('canonical-missing', 'low', p.url, 'no canonical link');
    if (p.textLength < LITTLE_TEXT && p.scripts) add('little-text-without-js', 'medium', p.url, `only ${p.textLength} characters of text before scripts run; compare with the page in a browser`);
    if (!p.title) add('title-missing', 'medium', p.url, 'no title');
    else titles.set(p.title, [...(titles.get(p.title) || []), p.url]);
    if (!p.description) add('description-missing', 'low', p.url, 'no meta description');
    if (!p.h1.length) add('h1-missing', 'low', p.url, 'no main heading');
    if (!p.viewport) add('viewport-missing', 'medium', p.url, 'no viewport tag for phones');
    if (!p.lang) add('lang-missing', 'low', p.url, 'no language on the html element');
    if (p.imagesWithoutAlt) add('images-without-alt', 'low', p.url, `${p.imagesWithoutAlt} image(s) with no alt attribute`);
    if (p.jsonLdInvalid) add('jsonld-invalid', 'medium', p.url, `${p.jsonLdInvalid} JSON-LD block(s) that do not parse`);
  }
  for (const [title, urls] of titles) if (urls.length > 1) for (const url of urls) add('title-duplicate', 'low', url, `"${title}" is used on ${urls.length} pages`, { others: urls.filter((u) => u !== url) });
  const rank = { high: 0, medium: 1, low: 2 };
  return out.sort((a, b) => rank[a.severity] - rank[b.severity]);
}

function render(s) {
  const out = [`${s.origin}: ${s.pages.length} URL(s) read${s.complete ? ', the whole site as far as links and sitemap show' : `, not the whole site (limit ${s.max})`}; ${s.sitemap.urls.length} in the sitemap; ${s.skipped.length} skipped because of robots.txt`];
  const groups = new Map();
  for (const f of s.findings) groups.set(f.id, [...(groups.get(f.id) || []), f]);
  for (const [id, list] of groups) {
    out.push('', `${list[0].severity.toUpperCase()}  ${id} (${list.length})`, ...list.slice(0, 5).map((f) => `  ${f.url}\n    ${f.detail}`));
    if (list.length > 5) out.push(`  and ${list.length - 5} more (--json or --out lists them all)`);
  }
  if (!s.findings.length) out.push('', 'No findings in what this tool checks.');
  const training = s.robots.bots.filter((b) => b.purpose === 'training' && b.access === 'blocked').map((b) => b.bot);
  if (training.length) out.push('', `NOTE  Training bots blocked: ${training.join(', ')}. That is a choice, not a search problem.`);
  if (s.robots.cloudflareManaged) out.push('NOTE  Part of robots.txt is added by Cloudflare; change it in the Cloudflare dashboard.');
  for (const u of s.sitemap.blocked || []) out.push(`NOTE  Sitemap not read, robots.txt blocks it for this tool: ${u}`);
  for (const u of s.sitemap.elsewhere || []) out.push(`NOTE  Sitemap on another host, not read: ${u}`);
  return out.join('\n');
}

async function main(argv) {
  const opts = { max: 25, delay: 500 };
  let url = null;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') opts.json = true;
    else if (a === '--out' && argv[i + 1]) opts.out = argv[++i];
    else if ((a === '--max' || a === '--delay') && /^\d+$/.test(argv[i + 1] || '')) opts[a.slice(2)] = Number(argv[++i]);
    else if (url === null && !a.startsWith('-')) url = a;
    else return fail(`unexpected argument: ${a}`);
  }
  if (url === null) return fail('usage: node site-snapshot.js <url> [--max 25] [--delay 500] [--out snapshot.json] [--json]');
  if (opts.max < 1 || opts.max > MAX_PAGES) return fail(`--max must be 1 to ${MAX_PAGES}`);
  const start = resolve(url);
  if (!start || !/^https?:$/.test(start.protocol) || start.username || start.password) return fail('give a full http or https URL, without a user name or password');
  if (opts.out && fs.existsSync(opts.out)) return fail(`${opts.out} already exists; choose a new name so the earlier snapshot is kept`);
  const result = await crawl(start, opts);
  const { snap } = result;
  if (result.robots.elsewhere) return fail(`robots.txt redirects to ${result.robots.elsewhere}; run again with that site's address if it is the one you mean`);
  if (result.robots.error) return fail(`${start.origin} did not answer (${result.robots.error})`);
  const first = result.pages && result.pages.get(start.href);
  if (first && first.status === null) return fail(`${start.href} did not answer (${first.error})`);
  let end = first;
  for (const seen = new Set(); end && end.redirectsTo && !seen.has(end.url); end = result.pages.get(end.redirectsTo)) {
    seen.add(end.url);
    if (new URL(end.redirectsTo).origin !== start.origin) return fail(`${start.href} redirects to ${end.redirectsTo}; run again with that address if it is the site you mean`);
  }
  snap.findings = findings(result);
  const json = JSON.stringify(snap, null, 2);
  if (opts.out) fs.writeFileSync(opts.out, `${json}\n`, { flag: 'wx' });
  console.log(opts.json ? json : render(snap));
  return snap.findings.some((f) => f.severity === 'high') ? 1 : 0;
}

function fail(message) {
  console.error(`site-snapshot: ${message}`);
  return 2;
}

if (require.main === module) {
  main(process.argv.slice(2)).then((code) => (process.exitCode = code), (err) => (process.exitCode = fail(err.message)));
}

module.exports = { parseHtml, robotsDirectives };
