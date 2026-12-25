#!/usr/bin/env node
'use strict';

// Computes per-post engagement metrics from a LinkedIn analytics export sheet saved as CSV, ranks the
// posts, compares groups by median and, with --previous, compares two periods. Reads a page's per-post sheet
// (likes, comments, reposts), a personal export's two side-by-side top-post lists (engagements only), or any
// CSV with those columns.
// It reports observed numbers only; recommendations are the agent's job and must be labelled as such.
// Usage: node post-metrics.js <posts.csv> [--followers N] [--group <column>]... [--previous <older.csv>] [--top 5] [--json]
// Exit: 0 report written, 2 bad arguments, unreadable file or missing columns. Read-only.

const fs = require('fs');

const COLUMNS = {
  impressions: /^impressions?$|^views?$/,
  engagements: /^(?:total )?engagements?$/,
  reactions: /^reactions?$|^likes?$/,
  comments: /^comments?$/,
  reposts: /^reposts?$|^shares?$|^reshares?$/,
  saves: /^saves?$/,
  sends: /^sends?$/,
  title: /^(?:post title|post|title|text|commentary|post url|url|link)$/,
  date: /^(?:created date|post publish date|date|published|published at)$/,
};
const MIN_POSTS_FOR_PATTERN = 10;

function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  const src = text.replace(/^﻿/, '');
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++;
      row.push(field);
      if (row.some((f) => f !== '')) rows.push(row);
      row = [];
      field = '';
    } else field += c;
  }
  row.push(field);
  if (row.some((f) => f !== '')) rows.push(row);
  return rows;
}

// A whole number, with commas between thousands or not. Anything else ("1.234", "N/A", "1.2K", blank) is unknown, not zero.
const count = (v) => (/^(?:\d+|\d{1,3}(?:[,\s]\d{3})+)(?:\.0+)?$/.test(String(v ?? '').trim()) ? Number(v.replace(/[,\s]/g, '')) : null);
const pct = (x) => (x == null ? '-' : `${(x * 100).toFixed(1)}%`);
function median(xs) {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

const names = (row) => row.map((h) => h.trim().toLowerCase().replace(/ \(total\)$/, ''));

// Exports can start with a title or description row, so take the first row that names impressions and one more column.
function findTable(rows) {
  const known = Object.values(COLUMNS);
  const at = rows.slice(0, 10).findIndex((r) => {
    const n = names(r);
    return n.some((h) => COLUMNS.impressions.test(h)) && n.filter((h) => known.some((re) => re.test(h))).length > 1;
  });
  const table = at < 0 ? rows : rows.slice(at);
  const head = names(table[0]);
  const urls = head.flatMap((h, i) => (/^post (?:url|link)$/.test(h) ? [i] : []));
  if (urls.length !== 2) return { table, topOnly: false };

  // A personal export: one list ranked by engagements, one by impressions, next to each other. Join them by URL.
  const [eng, imp] = ['engagements', 'impressions'].map((k) => head.findIndex((h) => COLUMNS[k].test(h)));
  if (eng < 0 || imp < 0) return { table, topOnly: false };
  const posts = new Map();
  for (const row of table.slice(1)) {
    for (const [col, slot] of [[eng, 2], [imp, 3]]) {
      const url = urls.filter((u) => u < col).pop();
      const key = (row[url] || '').trim();
      if (!key) continue;
      const post = posts.get(key) || [key, '', '', ''];
      if (COLUMNS.date.test(head[url + 1] || '')) post[1] ||= row[url + 1] || '';
      post[slot] = row[col] || '';
      posts.set(key, post);
    }
  }
  return { table: [['Post URL', 'Date', 'Engagements', 'Impressions'], ...posts.values()], topOnly: true };
}

function analyse(rows, { followers, groups = [], top = 5 } = {}) {
  if (!rows.length) throw new Error('the file is empty');
  const { table, topOnly } = findTable(rows);
  const [header, ...data] = table;
  const norm = names(header);
  const col = Object.fromEntries(Object.entries(COLUMNS).map(([k, re]) => [k, norm.findIndex((h) => re.test(h))]));
  // Page exports have both; a view is a video play, not an impression.
  const exact = norm.findIndex((h) => /^impressions?$/.test(h));
  if (exact >= 0) col.impressions = exact;
  const totalOnly = col.engagements >= 0 && (col.reactions < 0 || col.comments < 0);
  const missing = (totalOnly ? ['impressions'] : ['impressions', 'reactions', 'comments']).filter((k) => col[k] < 0);
  if (missing.length) throw new Error(`missing column(s): ${missing.join(', ')}; columns found: ${header.join(', ')}`);
  const groupIdx = groups.map((g) => {
    const i = norm.indexOf(g.toLowerCase());
    if (i < 0) throw new Error(`no column "${g}" to group by${topOnly ? '; a personal export has two lists, so first make one table with Post URL, Impressions, Engagements and your own columns' : ''}`);
    return [g, i];
  });

  const posts = [];
  const skipped = [];
  data.forEach((r, n) => {
    const get = (k) => (col[k] >= 0 ? count(r[col[k]]) : null);
    const label = (col.title >= 0 && r[col.title]) || `row ${n + 2}`;
    if (/^(?:grand )?totals?$/i.test(label.trim())) return skipped.push(`${label}: a total, not a post`);
    if (r.slice(header.length).some((c) => c.trim())) return skipped.push(`${label}: more cells than the header; probably a number with an unquoted comma`);
    for (const k of totalOnly ? ['impressions', 'engagements'] : ['impressions', 'reactions', 'comments', 'reposts']) {
      const raw = col[k] >= 0 ? (r[col[k]] ?? '').trim() : null;
      if (raw !== null && get(k) === null) return skipped.push(raw ? `${label}: ${k} "${raw}" is not a plain whole number` : `${label}: no ${k} figure`);
    }
    const impressions = get('impressions');
    if (!impressions) return skipped.push(`${label}: no impressions`);
    const total = get('engagements');
    const [reactions, comments, reposts] = [get('reactions'), get('comments'), totalOnly ? get('reposts') : get('reposts') ?? 0];
    posts.push({
      post: label.length > 70 ? `${label.slice(0, 67)}...` : label,
      date: col.date >= 0 ? r[col.date] : undefined,
      impressions,
      reactions,
      comments,
      reposts,
      engagementRate: (totalOnly ? total : reactions + comments + reposts) / impressions,
      commentRatio: reactions && comments != null ? comments / reactions : null,
      reachMultiple: followers ? impressions / followers : null,
      saveRate: get('saves') != null ? get('saves') / impressions : null,
      groups: Object.fromEntries(groupIdx.map(([g, i]) => [g, (r[i] || '(blank)').trim()])),
    });
  });

  const byRate = [...posts].sort((a, b) => b.engagementRate - a.engagementRate);
  const groupStats = groupIdx.map(([g]) => {
    const buckets = {};
    for (const p of posts) (buckets[p.groups[g]] ||= []).push(p.engagementRate);
    return {
      column: g,
      values: Object.entries(buckets)
        .map(([value, rates]) => ({ value, n: rates.length, medianEngagementRate: median(rates) }))
        .sort((a, b) => b.medianEngagementRate - a.medianEngagementRate),
    };
  });
  return {
    posts: posts.length,
    skipped,
    followers: followers || null,
    enoughForPatterns: posts.length >= MIN_POSTS_FOR_PATTERN,
    topOnly,
    engagement: totalOnly ? 'engagements' : 'reactions + comments + reposts',
    medianEngagementRate: median(posts.map((p) => p.engagementRate)),
    medianImpressions: median(posts.map((p) => p.impressions)),
    top: byRate.slice(0, top),
    bottom: byRate.slice(-top).reverse().filter((p) => !byRate.slice(0, top).includes(p)),
    groups: groupStats,
  };
}

function compare(now, before) {
  if (now.engagement !== before.engagement || now.topOnly !== before.topOnly) throw new Error('the two files count engagement differently (a personal export and a full table?); compare two exports of the same kind');
  const pair = (k) => ({ previous: before[k], current: now[k], ratio: before[k] ? now[k] / before[k] : null });
  return { posts: pair('posts'), medianImpressions: pair('medianImpressions'), medianEngagementRate: pair('medianEngagementRate'), enoughForPatterns: now.enoughForPatterns && before.enoughForPatterns };
}

function render(r) {
  const row = (p) => `  ${pct(p.engagementRate).padStart(6)}  ${String(p.impressions).padStart(7)} imp  comments/reactions ${p.commentRatio == null ? '-' : p.commentRatio.toFixed(2)}${p.reachMultiple == null ? '' : `  reach x${p.reachMultiple.toFixed(2)}`}  ${p.post}`;
  const out = [`OBSERVED  ${r.posts} post(s)${r.skipped.length ? `, ${r.skipped.length} left out` : ''}`, `Median engagement rate: ${pct(r.medianEngagementRate)}  (${r.engagement.includes('+') ? `(${r.engagement})` : r.engagement} / impressions)`];
  if (r.skipped.length) out.push('', 'LEFT OUT', ...r.skipped.slice(0, 10).map((x) => `  ${x}`), ...(r.skipped.length > 10 ? [`  and ${r.skipped.length - 10} more (--json lists them all)`] : []), '');
  if (r.topOnly) out.push('This export lists only the top posts, so it is not a sample of everything published. Weak posts are missing.');
  if (r.change) {
    const { posts, medianImpressions: i, medianEngagementRate: e } = r.change;
    const x = (p) => (p.ratio == null ? '' : `  x${p.ratio.toFixed(2)}`);
    out.push('', 'AGAINST THE PREVIOUS PERIOD', `  posts ${posts.previous} -> ${posts.current}`, `  median impressions ${i.previous ?? '-'} -> ${i.current ?? '-'}${x(i)}`, `  median engagement rate ${pct(e.previous)} -> ${pct(e.current)}${x(e)}`);
    if (!r.change.enoughForPatterns) out.push(`  Too few posts to call this a trend (need ${MIN_POSTS_FOR_PATTERN}+ in both periods).`);
  }
  if (!r.followers) out.push('Reach multiple not computed: pass --followers N to compare impressions with audience size.');
  out.push('', 'TOP BY ENGAGEMENT RATE', ...r.top.map(row));
  if (r.bottom.length) out.push('', 'BOTTOM', ...r.bottom.map(row));
  for (const g of r.groups) {
    out.push('', `BY ${g.column.toUpperCase()} (median engagement rate)`);
    for (const v of g.values) out.push(`  ${pct(v.medianEngagementRate).padStart(6)}  n=${v.n}${v.n < 3 ? ' (too few to compare)' : ''}  ${v.value}`);
  }
  out.push('', r.enoughForPatterns ? `${r.posts} posts: enough to look for patterns; still state each finding with its n.` : `Only ${r.posts} post(s): too few to call a pattern (need ${MIN_POSTS_FOR_PATTERN}+). Report the numbers, not conclusions.`);
  return out.join('\n') + '\n';
}

function main(argv) {
  let file;
  const opts = { groups: [], top: 5 };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') opts.json = true;
    else if (a === '--followers' || a === '--group' || a === '--top' || a === '--previous') {
      if (argv[i + 1] === undefined) return fail(`${a} needs a value`);
      const v = argv[++i];
      if (a === '--group') opts.groups.push(v);
      else if (a === '--previous') opts.previous = v;
      else opts[a.slice(2)] = Number(v);
    } else if (a.startsWith('--')) return fail(`unknown option ${a}`);
    else if (file) return fail('give one CSV file');
    else file = a;
  }
  if (!file) return fail('give a CSV file (save the LinkedIn export sheet with the per-post rows as CSV)');
  if (opts.followers !== undefined && !(opts.followers > 0)) return fail('--followers must be a positive number');
  if (!(opts.top > 0)) return fail('--top must be a positive number');
  let r;
  try {
    r = analyse(parseCsv(fs.readFileSync(file, 'utf8')), opts);
    if (opts.previous) r.change = compare(r, analyse(parseCsv(fs.readFileSync(opts.previous, 'utf8'))));
  } catch (e) {
    return fail(e.code ? `cannot read ${e.path || file}: ${e.code}` : e.message);
  }
  process.stdout.write(opts.json ? JSON.stringify(r, null, 2) + '\n' : render(r));
  return 0;
}

function fail(msg) {
  process.stderr.write(`post-metrics: ${msg}\n`);
  return 2;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));

module.exports = { parseCsv, analyse };
