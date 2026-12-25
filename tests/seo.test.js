'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');

const DIR = path.join(__dirname, '..', 'skills', 'seo-audit', 'scripts');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'kl-seo-'));
const run = (script, args, input) => spawnSync(process.execPath, [path.join(DIR, script), ...args], { encoding: 'utf8', input });
// Async, because the test server lives in this process.
const runAsync = (script, args) => new Promise((resolve) => {
  const p = spawn(process.execPath, [path.join(DIR, script), ...args]);
  let stdout = '';
  let stderr = '';
  p.stdout.on('data', (d) => (stdout += d));
  p.stderr.on('data', (d) => (stderr += d));
  p.on('close', (status) => resolve({ status, stdout, stderr }));
});

const robots = (text, ...args) => JSON.parse(run('robots-check.js', ['-', '--json', ...args], text).stdout);
const access = (text, bot, ...args) => robots(text, ...args).bots.find((b) => b.bot === bot).access;

test('robots-check gives every user agent in a shared group the same rules', () => {
  const text = 'User-agent: GPTBot\nUser-agent: OAI-SearchBot\nDisallow: /\n';
  assert.strictEqual(access(text, 'GPTBot'), 'blocked');
  assert.strictEqual(access(text, 'OAI-SearchBot'), 'blocked');
  assert.strictEqual(access(text, 'Googlebot'), 'allowed');
});

test('robots-check matches names in any case, merges repeated groups and prefers a named group to *', () => {
  assert.strictEqual(access('user-agent: oai-searchbot\ndisallow: /\n', 'OAI-SearchBot'), 'blocked');
  assert.strictEqual(access('User-agent: Googlebot\nAllow: /x\n\nUser-agent: *\nDisallow: /\n', 'Googlebot'), 'allowed');
  assert.strictEqual(access('User-agent: Googlebot\nAllow: /x\n\nUser-agent: Googlebot\nDisallow: /\n', 'Googlebot'), 'blocked');
  assert.strictEqual(access('User-agent: *\nDisallow: /\n', 'PerplexityBot'), 'blocked');
});

test('robots-check applies the longest rule, allow on a tie, wildcards and the end anchor', () => {
  const text = 'User-agent: *\nDisallow: /shop\nAllow: /shop/public\nDisallow: /*.pdf$\nDisallow: /tie\nAllow: /tie\n';
  const at = (p) => access(text, 'Googlebot', '--path', p);
  assert.strictEqual(at('/shop/cart'), 'blocked');
  assert.strictEqual(at('/shop/public/1'), 'allowed');
  assert.strictEqual(at('/a/b.pdf'), 'blocked');
  assert.strictEqual(at('/a/b.pdf?x=1'), 'allowed');
  assert.strictEqual(at('/tie'), 'allowed');
  assert.strictEqual(access(text, 'Googlebot'), 'partly');
  assert.strictEqual(access('User-agent: *\nDisallow:\n', 'Googlebot'), 'allowed');
});

test('robots-check ignores comments, BOM and CRLF, and other lines do not split a group', () => {
  assert.strictEqual(access('\ufeffUser-agent: Googlebot # main\r\nSitemap: https://e.com/s.xml\r\nUser-agent: bingbot\r\nDisallow: / # all\r\n', 'Googlebot'), 'blocked');
});

test('robots-check separates search, user and training bots, and refuses a web page', () => {
  const out = robots('User-agent: GPTBot\nDisallow: /\n');
  assert.strictEqual(out.bots.find((b) => b.bot === 'GPTBot').purpose, 'training');
  assert.deepStrictEqual(out.searchBlocked, []);
  assert.strictEqual(run('robots-check.js', ['-'], 'User-agent: GPTBot\nDisallow: /\n').status, 0);
  assert.strictEqual(run('robots-check.js', ['-'], 'User-agent: OAI-SearchBot\nDisallow: /\n').status, 1);
  assert.strictEqual(run('robots-check.js', ['-'], '<!doctype html><html></html>').status, 2);
});

test('robots-check stays fast on a pattern full of wildcards', () => {
  const start = process.hrtime.bigint();
  access(`User-agent: *\nDisallow: /${'*a'.repeat(200)}b\n`, 'Googlebot', '--path', `/${'a'.repeat(4000)}`);
  assert.ok(Number(process.hrtime.bigint() - start) / 1e9 < 5);
});

const page = (title, body = '', head = '') => `<!doctype html><html lang="en"><head><title>${title}</title><meta name="viewport" content="width=device-width"><meta name="description" content="About ${title}">${head}</head><body><h1>${title}</h1><p>${'Real words on the page. '.repeat(20)}</p>${body}</body></html>`;

async function site(routes, fn) {
  const hits = [];
  const server = http.createServer((req, res) => {
    hits.push(req.url);
    let r = routes[req.url];
    if (typeof r === 'function') r = r(server.address().port);
    if (r === undefined) r = { status: 404, body: 'none' };
    if (typeof r === 'string') r = { body: r };
    res.writeHead(r.status || 200, { 'content-type': r.type || (req.url.endsWith('.txt') ? 'text/plain' : req.url.endsWith('.xml') ? 'application/xml' : 'text/html; charset=utf-8'), ...r.headers });
    res.end(r.body || '');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const snap = async (...args) => {
    const r = await runAsync('site-snapshot.js', [`${origin}/`, '--delay', '0', '--json', ...args]);
    return { ...r, data: r.stdout ? JSON.parse(r.stdout) : null, ids: r.stdout ? JSON.parse(r.stdout).findings.map((f) => `${f.id} ${f.url.replace(origin, '')}`) : [] };
  };
  try {
    await fn({ origin, hits, snap });
  } finally {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  }
}
const sitemap = (...paths) => (port) => ({ body: `<?xml version="1.0"?><urlset>${paths.map((p) => `<url><loc>http://127.0.0.1:${port}${p}</loc></url>`).join('')}</urlset>` });

test('site-snapshot reports a healthy small site without findings', async () => {
  await site({ '/robots.txt': 'User-agent: *\nDisallow:\n', '/sitemap.xml': sitemap('/', '/a'), '/': (p) => page('Home', '<a href="/a">A</a>', `<link rel="canonical" href="http://127.0.0.1:${p}/">`), '/a': (p) => page('A', '<a href="/">Home</a>', `<link rel="canonical" href="http://127.0.0.1:${p}/a">`) }, async ({ snap }) => {
    const r = await snap();
    assert.deepStrictEqual(r.ids, []);
    assert.strictEqual(r.status, 0, r.stderr);
    assert.strictEqual(r.data.complete, true);
    assert.strictEqual(r.data.pages.length, 2);
  });
});

test('site-snapshot finds what stops indexing', async () => {
  await site({
    '/robots.txt': 'User-agent: OAI-SearchBot\nDisallow: /\n',
    '/sitemap.xml': sitemap('/', '/hidden', '/header', '/gone', '/old'),
    '/': (p) => page('Home', '<a href="/copy">c</a><a href="/missing">m</a><a href="/hop">h</a>', `<link rel="canonical" href="http://127.0.0.1:${p}/">`),
    '/hidden': page('Hidden', '', '<meta content="NOINDEX, follow" name="Robots">'),
    '/header': { body: page('Header'), headers: { 'X-Robots-Tag': 'noindex' } },
    '/copy': (p) => page('Home', '', `<link href='http://127.0.0.1:${p}/' rel='canonical'>`),
    '/old': { status: 301, headers: { location: '/copy' } },
    '/hop': { status: 302, headers: { location: '/hop2' } },
    '/hop2': { status: 301, headers: { location: '/copy' } },
  }, async ({ snap }) => {
    const { ids, status, data } = await snap();
    for (const want of ['search-bot-blocked /robots.txt', 'noindex /hidden', 'noindex /header', 'canonical-elsewhere /copy', 'sitemap-lists-noindex /hidden', 'sitemap-lists-redirect /old', 'sitemap-lists-error /gone', 'broken-link /missing', 'redirect-chain /hop']) assert.ok(ids.includes(want), `${want} in ${ids.join(', ')}`);
    assert.strictEqual(status, 1);
    assert.match(data.findings.find((f) => f.id === 'broken-link').detail, /linked from .*\//);
  });
});

test('site-snapshot checks page content from the HTML a crawler receives', async () => {
  await site({
    '/': page('Home', '<a href="/app">a</a><a href="/bad">b</a><a href="/twin">t</a>'),
    '/app': '<html><head><title>App</title></head><body><div id="root"></div><script src="/x.js"></script></body></html>',
    '/bad': '<html lang="en"><head><meta name="viewport" content="x"><meta name="robots" content="nosnippet"><script type="application/ld+json">{"@type":"Article",}</script></head><body><svg><title>Icon</title></svg><!-- <h1>old</h1> --><p>Words</p><img src="a.png"><img src="b.png" alt=""></body></html>',
    '/twin': page('Home'),
  }, async ({ snap }) => {
    const { ids, data } = await snap();
    for (const want of ['little-text-without-js /app', 'viewport-missing /app', 'title-missing /bad', 'h1-missing /bad', 'jsonld-invalid /bad', 'nosnippet /bad', 'title-duplicate /twin', 'title-duplicate /', 'sitemap-missing /']) assert.ok(ids.includes(want), `${want} in ${ids.join(', ')}`);
    assert.strictEqual(data.pages.find((p) => p.url.endsWith('/bad')).imagesWithoutAlt, 1);
  });
});

test('site-snapshot reads JSON-LD types inside @graph and arrays', async () => {
  await site({ '/': page('Home', '', '<script type="application/ld+json">{"@graph":[{"@type":"Organization"},{"@type":["WebSite","Thing"]}]}</script>') }, async ({ snap }) => {
    assert.deepStrictEqual((await snap()).data.pages[0].jsonLdTypes, ['Organization', 'WebSite', 'Thing']);
  });
});

test('site-snapshot stays on the site, obeys robots.txt and the page limit', async () => {
  let elsewhere = 0;
  const other = http.createServer((q, s) => { elsewhere++; s.end('secret'); });
  await new Promise((resolve) => other.listen(0, '127.0.0.1', resolve));
  const away = `http://127.0.0.1:${other.address().port}`;
  try {
    await site({
      '/robots.txt': `User-agent: *\nDisallow: /private\nSitemap: ${away}/sitemap.xml\n`,
      '/': page('Home', `<a href="/private">p</a><a href="${away}/x">x</a><a href="/out">o</a><a href="mailto:a@b.c">m</a><a href="/1">1</a><a href="/2">2</a><a href="/3">3</a>`),
      '/out': { status: 302, headers: { location: `${away}/internal` } }, '/1': page('1'), '/2': page('2'), '/3': page('3'),
    }, async ({ snap, hits }) => {
      const r = await snap('--max', '3');
      assert.strictEqual(elsewhere, 0);
      assert.ok(!hits.includes('/private'));
      assert.strictEqual(r.data.pages.length, 3);
      assert.strictEqual(r.data.complete, false);
    });
  } finally {
    await new Promise((resolve) => other.close(resolve));
  }
});

test('site-snapshot does not call a refusal to this tool a crawler block', async () => {
  await site({ '/': { status: 403, body: 'no' } }, async ({ snap }) => {
    const r = await snap();
    assert.deepStrictEqual(r.ids.filter((i) => /bot|error|refused/.test(i)), ['refused-this-tool /']);
    assert.match(r.data.findings.find((f) => f.id === 'refused-this-tool').detail, /does not show/);
  });
});

test('site-snapshot treats a robots.txt server error as a full block, and a missing one as open', async () => {
  await site({ '/robots.txt': { status: 503 }, '/': page('Home') }, async ({ snap }) => {
    const r = await snap();
    assert.ok(r.ids.includes('robots-server-error /robots.txt'));
    assert.strictEqual(r.data.pages.length, 0);
  });
  await site({ '/': page('Home') }, async ({ snap }) => assert.strictEqual((await snap()).data.pages.length, 1));
});

test('site-snapshot reads a sitemap index and never overwrites a saved snapshot', async () => {
  await site({ '/sitemap.xml': (p) => ({ body: `<sitemapindex><sitemap><loc>http://127.0.0.1:${p}/s1.xml</loc></sitemap></sitemapindex>` }), '/s1.xml': sitemap('/deep?a=1&amp;b=2'), '/': page('Home'), '/deep?a=1&b=2': page('Deep') }, async ({ snap, origin }) => {
    const out = path.join(tmp(), 's.json');
    const r = await snap('--out', out);
    assert.ok(r.data.pages.some((p) => p.url === `${origin}/deep?a=1&b=2`));
    assert.strictEqual(JSON.parse(fs.readFileSync(out, 'utf8')).pages.length, 2);
    assert.strictEqual((await snap('--out', out)).status, 2);
  });
  for (const args of [[], ['ftp://x'], ['file:///etc/passwd'], ['http://user:pw@example.com/'], ['http://127.0.0.1:1/', '--max', '0']]) assert.strictEqual((await runAsync('site-snapshot.js', args)).status, 2, args.join(' '));
});

const O = 'https://e.com';
const snapFile = (over) => {
  const f = path.join(tmp(), 'x.json');
  fs.writeFileSync(f, JSON.stringify({ format: 'kete-seo-snapshot', version: 1, origin: O, at: '2026-12-01T00:00:00Z', complete: true, robots: { status: 200, known: true }, sitemap: { read: true, whole: true, urls: [] }, unread: [], skipped: [], findings: [], ...over, pages: (over.pages || [{ url: `${O}/`, status: 200 }, { url: `${O}/a`, status: 200 }]).map((p) => ({ html: p.status === 200, canonicals: [], ...p })) }));
  return f;
};
const finding = (id, p, severity = 'high') => ({ id, url: O + p, severity, detail: 'x' });
const diff = (before, after, ...args) => {
  const r = run('snapshot-diff.js', [snapFile(before), snapFile(after), '--json', ...args]);
  return { ...r, out: r.stdout ? JSON.parse(r.stdout) : null };
};

test('snapshot-diff separates fixed, still there, new and never seen before', () => {
  const { out, status } = diff({ findings: [finding('noindex', '/a'), finding('h1-missing', '/')] }, { pages: [{ url: `${O}/`, status: 200 }, { url: `${O}/a`, status: 200 }, { url: `${O}/b`, status: 200 }], findings: [finding('h1-missing', '/'), finding('title-missing', '/a'), finding('noindex', '/b')] });
  const ids = (k) => out[k].map((f) => `${f.id} ${f.url.replace(O, '')}`);
  assert.deepStrictEqual([ids('fixed'), ids('open'), ids('new'), ids('firstSeen')], [['noindex /a'], ['h1-missing /'], ['title-missing /a'], ['noindex /b']]);
  assert.strictEqual(status, 1);
});

test('snapshot-diff never counts a problem as fixed on a page that was not read again', () => {
  for (const pages of [[{ url: `${O}/`, status: 200 }], [{ url: `${O}/`, status: 200 }, { url: `${O}/a`, status: 403 }], [{ url: `${O}/`, status: 200 }, { url: `${O}/a`, status: 500 }]]) {
    const { out, status } = diff({ findings: [finding('noindex', '/a')] }, { pages }, '--expect', 'noindex');
    assert.deepStrictEqual([out.fixed.length, out.unverified.length, status], [0, 1, 1]);
  }
  const robotsDown = diff({ findings: [finding('search-bot-blocked', '/robots.txt')] }, { robots: { status: null, known: false } });
  assert.strictEqual(robotsDown.out.unverified.length, 1);
});

test('snapshot-diff --expect passes only when that problem is gone, and must match something', () => {
  const before = { findings: [finding('noindex', '/a')] };
  assert.strictEqual(diff(before, {}, '--expect', 'noindex').status, 0);
  assert.strictEqual(diff(before, before, '--expect', 'noindex').status, 1);
  assert.strictEqual(diff(before, {}, '--expect', 'title-missing').status, 2);
  assert.strictEqual(diff(before, { origin: 'https://other.com' }).status, 2);
});

test('snapshot-diff counts a URL dropped from the sitemap as fixed only if the sitemap was read', () => {
  const before = { findings: [finding('sitemap-lists-error', '/old')], pages: [{ url: `${O}/`, status: 200 }, { url: `${O}/old`, status: 404 }] };
  assert.strictEqual(diff(before, {}).out.fixed.length, 1);
  assert.strictEqual(diff(before, { sitemap: { read: false, whole: false, urls: [] } }).out.unverified.length, 1);
});

const answers = (rows) => {
  const f = path.join(tmp(), 'a.jsonl');
  fs.writeFileSync(f, rows.map((r) => JSON.stringify(r)).join('\n'));
  return f;
};
const asked = (n, cited, extra = {}) => Array.from({ length: n }, (_, i) => ({ engine: 'chatgpt', question: `q${i % 5}`, mentioned: i < cited, cited: i < cited, ...extra }));

test('answer-share gives a rate with its range, per engine, and warns on small samples', () => {
  const out = JSON.parse(run('answer-share.js', [answers([...asked(10, 3), ...asked(40, 20, { engine: 'perplexity' })]), '--json']).stdout);
  const g = out.engines.find((e) => e.engine === 'chatgpt');
  assert.deepStrictEqual([g.answers, g.cited.count, g.cited.rate], [10, 3, 0.3]);
  assert.ok(Math.abs(g.cited.low - 0.108) < 0.001 && Math.abs(g.cited.high - 0.603) < 0.001);
  assert.strictEqual(g.small, true);
  assert.strictEqual(out.engines.find((e) => e.engine === 'perplexity').small, false);
});

test('answer-share compares only shared questions and says when a change is within the noise', () => {
  const cmp = (now, before) => JSON.parse(run('answer-share.js', [answers(now), '--previous', answers(before), '--json']).stdout).engines[0].change;
  assert.strictEqual(cmp(asked(10, 4), asked(10, 3)).verdict, 'within noise');
  assert.strictEqual(cmp(asked(100, 80), asked(100, 20)).verdict, 'up');
  assert.strictEqual(cmp(asked(100, 80).map((r) => ({ ...r, question: `new ${r.question}` })), asked(100, 20)).verdict, 'no shared questions');
  assert.strictEqual(run('answer-share.js', [answers([{ engine: 'x', question: 'q', mentioned: 'maybe', cited: true }])]).status, 2);
  assert.strictEqual(run('answer-share.js', [answers([])]).status, 2);
});

// Takes a snapshot, changes the site, takes another, and compares them.
async function beforeAfter(routes, change, { first = [], second = [], expect } = {}) {
  let result;
  await site(routes, async ({ origin, snap }) => {
    const dir = tmp();
    const [a, b] = ['a.json', 'b.json'].map((f) => path.join(dir, f));
    await snap('--out', a, ...first);
    for (const [k, v] of Object.entries(change)) if (v === undefined) delete routes[k]; else routes[k] = v;
    await snap('--out', b, ...second);
    const r = run('snapshot-diff.js', [a, b, '--json', ...(expect ? ['--expect', expect] : [])]);
    assert.ok(r.stdout, r.stderr);
    const out = JSON.parse(r.stdout);
    const ids = (k) => out[k].map((f) => `${f.id}${f.bot ? `:${f.bot}` : ''} ${f.url.replace(origin, '')}`);
    result = { status: r.status, fixed: ids('fixed'), new: ids('new'), open: ids('open'), unverified: ids('unverified'), firstSeen: ids('firstSeen') };
  });
  return result;
}
const linkTo = (...paths) => page('Home', paths.map((p) => `<a href="${p}">x</a>`).join(''));

test('a broken link is fixed only when the pages that had it were read again and it is gone or works', async () => {
  const start = () => ({ '/': linkTo('/missing', '/a'), '/a': page('A') });
  const go = (change, more) => beforeAfter(start(), change, { expect: 'broken-link', ...more });
  assert.strictEqual((await go({ '/': linkTo('/a') })).status, 0);
  assert.strictEqual((await go({ '/missing': page('Back') })).status, 0);
  for (const [name, change, more] of [
    ['linking page not reached', { '/': linkTo('/a', '/b', '/missing'), '/b': page('B') }, { second: ['--max', '2'] }],
    ['this tool now blocked', { '/robots.txt': 'User-agent: *\nDisallow: /\nUser-agent: Googlebot\nUser-agent: bingbot\nUser-agent: OAI-SearchBot\nUser-agent: Claude-SearchBot\nUser-agent: PerplexityBot\nAllow: /\n' }],
    ['redirects to another missing page', { '/missing': { status: 301, headers: { location: '/gone' } } }],
    ['linking page fails', { '/': { status: 500 } }],
    ['link after the cut', { '/': page('Home', `${'x'.repeat(3.2e6)}<a href="/missing">x</a>`) }],
  ]) {
    const r = await go(change, more);
    assert.deepStrictEqual([r.status, r.fixed.filter((f) => f.startsWith('broken-link'))], [1, []], name);
  }
});

test('a robots block is fixed only when a real robots.txt was read, and each bot counts on its own', async () => {
  const home = { '/': page('Home') };
  const blocked = { ...home, '/robots.txt': 'User-agent: *\nDisallow: /\n' };
  for (const now of [{ status: 403 }, { status: 429 }, '<html>oops</html>', 'User-agent: *\nDisallow: /\nAllow: /$\n']) {
    const r = await beforeAfter({ ...blocked }, { '/robots.txt': now }, { expect: 'search-bot-blocked' });
    assert.deepStrictEqual([r.status, r.fixed.filter((f) => f.startsWith('search-bot'))], [1, []], JSON.stringify(now));
  }
  assert.strictEqual((await beforeAfter({ ...blocked }, { '/robots.txt': 'User-agent: *\nDisallow: /admin\n' }, { expect: 'search-bot-blocked' })).status, 0);
  const worse = await beforeAfter({ ...home, '/robots.txt': 'User-agent: PerplexityBot\nDisallow: /\n' }, { '/robots.txt': 'User-agent: *\nDisallow: /\n' });
  assert.ok(worse.new.includes('search-bot-blocked:Googlebot /robots.txt'));
  assert.strictEqual(worse.status, 1);
});

test('sitemap problems stay unverified while part of the sitemap cannot be read', async () => {
  const index = (p) => ({ body: `<sitemapindex><sitemap><loc>http://127.0.0.1:${p}/s1.xml</loc></sitemap><sitemap><loc>http://127.0.0.1:${p}/s2.xml</loc></sitemap></sitemapindex>` });
  const r = await beforeAfter({ '/': page('Home'), '/sitemap.xml': index, '/s1.xml': sitemap('/'), '/s2.xml': sitemap('/gone') }, { '/s2.xml': { status: 503 } }, { expect: 'sitemap-lists-error' });
  assert.deepStrictEqual([r.status, r.unverified], [1, ['sitemap-lists-error /gone']]);
  const linked = await beforeAfter({ '/': linkTo('/a'), '/a': page('A', '', '<meta name="robots" content="noindex">'), '/sitemap.xml': sitemap('/', '/a') }, { '/sitemap.xml': { status: 503 } }, { expect: 'sitemap-lists-noindex' });
  assert.strictEqual(linked.status, 1);
});

test('hiding a page does not count as fixing its content, and changing its type does not lift noindex', async () => {
  const bare = (head = '') => `<html><head>${head}</head><body><p>${'word '.repeat(60)}</p></body></html>`;
  for (const head of ['<meta name="robots" content="noindex">', '<link rel="canonical" href="/">']) {
    const r = await beforeAfter({ '/': linkTo('/a'), '/a': bare() }, { '/a': bare(head) }, { expect: 'title-missing' });
    assert.deepStrictEqual([r.status, r.fixed.filter((f) => /missing \/a/.test(f) && !f.startsWith('canonical'))], [1, []], head);
  }
  const noindex = { body: page('A'), headers: { 'x-robots-tag': 'noindex' } };
  assert.strictEqual((await beforeAfter({ '/': linkTo('/a'), '/a': noindex }, { '/a': { ...noindex, type: 'text/plain' } }, { expect: 'noindex' })).status, 1);
});

test('a duplicate title needs both pages read again, and is not new when the first run missed one', async () => {
  const routes = () => ({ '/': linkTo('/a', '/b'), '/a': page('Same'), '/b': page('Same') });
  assert.strictEqual((await beforeAfter(routes(), {}, { expect: 'title-duplicate', second: ['--max', '2'] })).status, 1);
  const r = await beforeAfter(routes(), {}, { first: ['--max', '2'] });
  assert.deepStrictEqual([r.status, r.new], [0, []]);
});

test('a link that breaks after the first run is new', async () => {
  const r = await beforeAfter({ '/': linkTo('/a'), '/a': page('A') }, { '/': linkTo('/a', '/typo') });
  assert.deepStrictEqual([r.status, r.new], [1, ['broken-link /typo']]);
});

test('a redirect chain is unverified when its end was not read', async () => {
  const to = (location) => ({ status: 301, headers: { location } });
  const routes = { '/': linkTo('/h'), '/h': to('/h2'), '/h2': to('/a'), '/a': page('A') };
  assert.strictEqual((await beforeAfter(routes, {}, { expect: 'redirect-chain', second: ['--max', '2'] })).status, 1);
});

test('robots-check treats emoji, encoded wildcards and dollar signs as RFC 9309 does', () => {
  assert.strictEqual(access('User-agent: *\nDisallow: /😀\n', 'Googlebot', '--path', '/about'), 'allowed');
  assert.strictEqual(access('User-agent: *\nDisallow: /😀\n', 'Googlebot', '--path', '/😀'), 'blocked');
  assert.strictEqual(access('User-agent: *\nDisallow: /a-%2A.html\n', 'Googlebot', '--path', '/a-*.html'), 'blocked');
  assert.strictEqual(access('User-agent: *\nDisallow: /p$x\n', 'Googlebot', '--path', '/p%24x'), 'blocked');
});

test('site-snapshot is complete only when everything it knows of was read', async () => {
  for (const routes of [{ '/': page('Home'), '/robots.txt': 'User-agent: *\nDisallow: /\n' }, { '/': { status: 500 } }, { '/': { status: 403 } }, { '/': page('Home', 'x'.repeat(3.2e6)) }]) {
    await site(routes, async ({ snap }) => assert.strictEqual((await snap()).data.complete, false));
  }
});

test('site-snapshot does not crawl when robots.txt says 429 or points to another site', async () => {
  await site({ '/': page('Home'), '/robots.txt': { status: 429 } }, async ({ snap, hits }) => {
    const r = await snap();
    assert.ok(!hits.includes('/'));
    assert.ok(r.data.robots.bots.every((b) => b.access === 'unknown'));
  });
  await site({ '/': page('Home'), '/robots.txt': { status: 301, headers: { location: 'http://localhost:1/robots.txt' } } }, async ({ snap, hits }) => {
    const r = await snap();
    assert.strictEqual(r.status, 2);
    assert.match(r.stderr, /localhost:1/);
    assert.ok(!hits.includes('/'));
  });
});

test('site-snapshot flags a robots header it cannot assign to a bot', async () => {
  await site({ '/': { body: page('Home'), headers: { 'x-robots-tag': ['bingbot: noarchive', 'noindex'] } } }, async ({ snap }) => assert.ok((await snap()).ids.includes('robots-header-unclear /')));
});

test('site-snapshot reads past markup mistakes the way browsers do', async () => {
  const rest = '<head><title>T</title><meta name="viewport" content="x"><meta name="robots" content="noindex"></head><body><h1>H</h1></body></html>';
  const { parseHtml } = require(path.join(DIR, 'site-snapshot.js'));
  for (const start of ['<html lang="en"">', "<html data-x=it's>", "<?xml it's?><html>", '<!--><html>', '<!-- a --!><html>', '<html><svg><style/></svg>', '<html><svg><title/></svg>']) {
    const doc = parseHtml(start + rest);
    assert.deepStrictEqual([doc.title, doc.metas.length, doc.h1], ['T', 2, ['H']], start);
  }
  assert.deepStrictEqual(parseHtml('<h1>A</h2><p>x</p>').h1, ['A']);
  assert.deepStrictEqual(parseHtml('<h1>A').h1, ['A']);
});

test('site-snapshot accepts valid sitemaps and canonicals in all their forms', async () => {
  const quiet = async (routes, args = []) => site(routes, async ({ snap }) => {
    const r = await snap(...args);
    assert.deepStrictEqual(r.ids, []);
  });
  const self = (title, at) => (p) => ({ body: page(title), headers: { link: `<http://127.0.0.1:${p}${at}>; rel="canonical"` } });
  await quiet({ '/': self('Home', '/'), '/robots.txt': 'User-agent: *\nDisallow: /img/\n', '/l?f[0]=a': self('List', '/l?f[0]=a'), '/caf%C3%A9': self('Coffee', '/caf%c3%a9'), '/sitemap.xml': (p) => ({ body: `<urlset><url><loc>http://127.0.0.1:${p}/</loc><image:image><image:loc>http://127.0.0.1:${p}/img/a.jpg</image:loc></image:image></url><url><loc><![CDATA[http://127.0.0.1:${p}/l?f[0]=a]]></loc></url><url><loc>http://127.0.0.1:${p}/caf%c3%a9</loc></url></urlset>` }) });
  await quiet({ '/': self('Home', '/'), '/robots.txt': 'Sitemap: /urls.txt\n', '/urls.txt': (p) => ({ body: `http://127.0.0.1:${p}/\n` }) });
});

test('site-snapshot reports a missing start page, broken links behind redirects and long loops', async () => {
  const to = (location) => ({ status: 302, headers: { location } });
  await site({}, async ({ snap }) => {
    const r = await snap();
    assert.ok(r.ids.includes('start-page-error /'));
    assert.strictEqual(r.status, 1);
  });
  const loop = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`/l${i}`, to(`/l${(i + 1) % 12}`)]));
  await site({ '/': linkTo('/r', '/l0'), '/r': to('/gone'), ...loop }, async ({ snap }) => {
    const { ids } = await snap();
    assert.ok(ids.includes('broken-link /gone') && ids.includes('redirect-loop /l0'), ids.join(', '));
  });
  await site({ '/': to('/en'), '/en': page('Home', '', '<meta name="robots" content="noindex">') }, async ({ snap }) => assert.strictEqual((await snap()).data.findings.find((f) => f.id === 'noindex').severity, 'high'));
});

test('site-snapshot caps the links it remembers and does not read a sitemap robots.txt blocks', async () => {
  const many = (n) => page(`P${n}`, Array.from({ length: 30000 }, (_, i) => `<a href="/${n}-${i}">x</a>`).join(''));
  await site({ '/': many(0) }, async ({ snap }) => {
    const { data } = await snap('--max', '1');
    assert.ok(data.unread.length <= 20000);
    assert.strictEqual(data.linksCut, true);
  });
  await site({ '/': page('Home'), '/robots.txt': 'User-agent: *\nDisallow: /sitemap.xml\n', '/sitemap.xml': sitemap('/') }, async ({ snap, hits }) => {
    const { ids } = await snap();
    assert.ok(!hits.includes('/sitemap.xml'));
    assert.ok(!ids.some((i) => i.startsWith('sitemap-missing')));
  });
});

test('answer-share does not mistake a different mix of questions for a change', () => {
  const rows = (question, n, cited) => Array.from({ length: n }, (_, i) => ({ engine: 'x', question, mentioned: true, cited: i < cited }));
  const out = JSON.parse(run('answer-share.js', [answers([...rows('brand', 10, 9), ...rows('generic', 90, 9)]), '--previous', answers([...rows('brand', 90, 81), ...rows('generic', 10, 1)]), '--json']).stdout);
  assert.strictEqual(out.engines[0].change.verdict, 'within noise');
});

test('robots-check does not take an ordinary rule for a site-wide block', () => {
  for (const rule of ['/a', '/*page', '/*-', '/*o']) assert.strictEqual(access(`User-agent: *\nDisallow: ${rule}\n`, 'Googlebot'), 'partly', rule);
  for (const rules of ['Disallow: /', 'Disallow: /*', 'Disallow: /\nAllow: /$']) assert.strictEqual(access(`User-agent: *\n${rules}\n`, 'Googlebot'), 'blocked', rules);
});

test('site-snapshot does not stall on a sitemap index that repeats itself', async () => {
  const body = require('node:zlib').gzipSync(`<sitemapindex>${'<loc>/sitemap.xml</loc><loc>/x.xml</loc>'.repeat(200000)}</sitemapindex>`);
  await site({ '/': page('Home'), '/sitemap.xml': { body } }, async ({ snap, hits }) => {
    const start = process.hrtime.bigint();
    await snap();
    assert.ok(Number(process.hrtime.bigint() - start) / 1e9 < 10);
    assert.deepStrictEqual(hits.filter((h) => h.endsWith('.xml')), ['/sitemap.xml', '/x.xml']);
  });
});

test('site-snapshot is not complete when the default sitemap has a server error', async () => {
  await site({ '/': page('Home'), '/sitemap.xml': { status: 503 } }, async ({ snap }) => assert.strictEqual((await snap()).data.complete, false));
});

test('an unclear header, an unreadable robots.txt or a nofollow link is not a fix', async () => {
  const at = (second, meta) => ({ body: page('Home', '', meta), headers: { 'x-robots-tag': ['bingbot: noarchive', second] } });
  for (const d of ['nosnippet', 'noindex']) {
    const r = await beforeAfter({ '/': at(d, `<meta name="robots" content="${d}">`), '/sitemap.xml': sitemap('/') }, { '/': at(d, '') });
    assert.deepStrictEqual(r.fixed, [], d);
  }
  const robotsGone = await beforeAfter({ '/': page('Home'), '/robots.txt': 'Sitemap: /full.xml\n', '/full.xml': sitemap('/', '/gone'), '/sitemap.xml': sitemap('/') }, { '/robots.txt': { status: 403 } });
  assert.deepStrictEqual(robotsGone.fixed, []);
  const nofollow = await beforeAfter({ '/': linkTo('/m') }, { '/': page('Home', '<a rel="nofollow" href="/m">x</a>') }, { expect: 'broken-link' });
  assert.deepStrictEqual([nofollow.status, nofollow.fixed], [1, []]);
});

test('problems that were hidden before are not called new', async () => {
  const bare = (head) => `<html lang="en"><head><title>A</title>${head}</head><body><p>words</p></body></html>`;
  const shown = await beforeAfter({ '/': linkTo('/a'), '/a': bare('<meta name="robots" content="noindex">') }, { '/a': bare('') }, { expect: 'noindex' });
  assert.deepStrictEqual([shown.status, shown.new], [0, []]);
  assert.ok(shown.firstSeen.includes('h1-missing /a'));
  const reached = await beforeAfter({ '/': linkTo('/a'), '/a': page('A'), '/sitemap.xml': sitemap('/', '/a', '/gone') }, {}, { first: ['--max', '2'] });
  assert.deepStrictEqual(reached.new, []);
  const unknown = await beforeAfter({ '/': page('Home'), '/robots.txt': { status: 403 } }, { '/robots.txt': 'User-agent: *\nDisallow: /\n' });
  assert.ok(unknown.firstSeen.includes('search-bot-blocked:Googlebot /robots.txt'));
});

test('the usual fixes for duplicate titles and broken links pass', async () => {
  const twins = () => ({ '/': linkTo('/a', '/b'), '/a': page('Same'), '/b': page('Same') });
  for (const b of [page('Same', '', '<link rel="canonical" href="/a">'), { status: 301, headers: { location: '/a' } }]) {
    assert.strictEqual((await beforeAfter(twins(), { '/b': b }, { expect: 'title-duplicate' })).status, 0);
  }
  const both = page('Same', '', '<meta name="robots" content="noindex">');
  assert.strictEqual((await beforeAfter(twins(), { '/a': both, '/b': both }, { expect: 'title-duplicate' })).status, 1);
  const r = await beforeAfter({ '/': linkTo('/gone'), '/sitemap.xml': sitemap('/', '/gone') }, { '/': page('Home') }, { expect: 'broken-link' });
  assert.deepStrictEqual([r.status, r.fixed], [0, ['broken-link /gone']]);
});

test('site-snapshot stops when the start page ends on another site after several steps', async () => {
  const to = (location) => ({ status: 302, headers: { location } });
  await site({ '/': to('/en'), '/en': to('http://localhost:1/') }, async ({ snap }) => {
    const r = await snap();
    assert.strictEqual(r.status, 2);
    assert.match(r.stderr, /localhost:1/);
  });
});

test('site-snapshot handles a quote inside an unquoted value and escapes in a query', async () => {
  const { parseHtml } = require(path.join(DIR, 'site-snapshot.js'));
  const doc = parseHtml("<a href=/s?q='>x</a><h1>H</h1>");
  assert.deepStrictEqual([doc.anchors[0].href, doc.h1], ["/s?q='", ['H']]);
  await site({ '/': linkTo('/q?x=%C3%A9'), '/q?x=%C3%A9': page('Q', '', '<link rel="canonical" href="/q?x=%c3%a9">') }, async ({ snap }) => {
    assert.ok(!(await snap()).ids.some((i) => i.startsWith('canonical-elsewhere')));
  });
});

test('answer-share does not call a change on a handful of answers', () => {
  const row = (cited) => ({ engine: 'x', question: 'q', mentioned: cited, cited });
  const out = JSON.parse(run('answer-share.js', [answers([row(true), row(true)]), '--previous', answers([row(false), row(false)]), '--json']).stdout);
  assert.strictEqual(out.engines[0].change.verdict, 'too few answers to tell');
});

test('text that is not robots rules does not lift a block, and dropping a sitemap line does not fix its errors', async () => {
  const r = await beforeAfter({ '/': page('Home'), '/robots.txt': 'User-agent: *\nDisallow: /\n' }, { '/robots.txt': 'Access denied' }, { expect: 'search-bot-blocked' });
  assert.deepStrictEqual([r.status, r.fixed], [1, []]);
  assert.strictEqual(run('robots-check.js', ['-'], 'Access denied').status, 2);
  assert.strictEqual(run('robots-check.js', ['-'], '# nothing to block\n').status, 0);
  const dropped = await beforeAfter({ '/': page('Home'), '/robots.txt': 'Sitemap: /full.xml\n', '/full.xml': sitemap('/', '/gone'), '/sitemap.xml': sitemap('/') }, { '/robots.txt': 'User-agent: *\nDisallow:\n' }, { expect: 'sitemap-lists-error' });
  assert.strictEqual(dropped.status, 1);
});

test('max-snippet:0 in a second header is not lost', async () => {
  const at = (tag) => ({ body: page('Home'), headers: { 'x-robots-tag': tag } });
  assert.strictEqual((await beforeAfter({ '/': at('max-snippet:0') }, { '/': at(['bingbot: noarchive', 'max-snippet:0']) }, { expect: 'nosnippet' })).status, 1);
});

test('a link with a named entity is not reported as broken', async () => {
  await site({ '/': linkTo('/caf&eacute;') }, async ({ snap }) => assert.ok(!(await snap()).ids.some((i) => i.startsWith('broken-link'))));
});

test('site-snapshot stops reading sitemaps once it has enough addresses', async () => {
  const big = require('node:zlib').gzipSync(`<urlset>${Array.from({ length: 6000 }, (_, i) => `<loc>/p${i}</loc>`).join('')}</urlset>`);
  await site({ '/': page('Home'), '/sitemap.xml': '<sitemapindex><loc>/1.xml</loc><loc>/2.xml</loc></sitemapindex>', '/1.xml': { body: big }, '/2.xml': { body: big } }, async ({ snap, hits }) => {
    const { data } = await snap('--max', '1');
    assert.ok(!hits.includes('/2.xml'));
    assert.deepStrictEqual([data.sitemap.urls.length, data.sitemap.cut], [5000, true]);
  });
});

test('robots-check does not take a rule about percent signs for a site-wide block', () => {
  for (const rule of ['/%', '/*%']) assert.strictEqual(access(`User-agent: *\nDisallow: ${rule}\n`, 'Googlebot'), 'partly', rule);
});

test('snapshot-diff fails on a problem that got worse and on a serious one seen for the first time', async () => {
  const to = (href) => page('A', '', `<link rel="canonical" href="${href}">`);
  const worse = await beforeAfter({ '/': linkTo('/a'), '/a': to('/') }, { '/a': to('http://other.test/') });
  assert.deepStrictEqual([worse.status, worse.new], [1, ['canonical-elsewhere /a']]);
  assert.strictEqual((await beforeAfter({ '/': page('Home'), '/robots.txt': { status: 403 } }, { '/robots.txt': 'User-agent: *\nDisallow: /\n' })).status, 1);
});
