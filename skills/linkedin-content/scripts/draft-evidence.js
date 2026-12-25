#!/usr/bin/env node
'use strict';

// Compares a draft with the user's own material. Observations only: it does not judge quality or authorship.
//   source <draft> <notes...>        quotes that aren't word for word in the notes, and numbers the notes don't have
//   voice  <draft> <approved-dir>    where sentence length, emoji, questions... fall outside the user's approved posts
//   diff   <draft> <published>       what the user cut, added and moved
//   hooks  <file>                    opening lines (one per line) that are the same idea reworded
// Usage: node draft-evidence.js <mode> <draft | -> ... [--json]
// Exit: 0 nothing to fix, 1 source or hooks found a problem, 2 bad arguments or unreadable input. Read-only.

const fs = require('fs');
const path = require('path');

const MIN_POSTS = 3;
const NEWEST = 20;
const SAME_IDEA = 0.5;

const norm = (s) => s.normalize('NFC').replace(/[‘’‹›]/g, "'").replace(/[“”«»„「」『』]/g, '"').replace(/…/g, '...').replace(/[–—]/g, '-').replace(/\s+/g, ' ').trim().toLowerCase();
const words = (s) => s.match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) || [];
const sentences = (s) => s.split('\n').flatMap((l) => l.replace(/^\s*(?:[-*•→]|\d+[.)])\s+/, '').split(/(?<=[.!?…]["”']?)\s+/)).map((x) => x.trim()).filter(Boolean);

const UNITS = 'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ');
const TENS = 'twenty thirty forty fifty sixty seventy eighty ninety'.split(' ');
const SPELLED = new RegExp(`\\b(?:(${TENS.join('|')})(?:[- ](${UNITS.slice(1, 10).join('|')}))?|(${UNITS.join('|')}))\\b(\\s+per ?cent\\b)?`, 'gi');

const CURRENCY = Object.entries({
  $: ['US$', '$', 'USD', 'dollars', 'dollar'], '€': ['€', 'EUR', 'euros', 'euro'], '£': ['£', 'GBP', 'pounds', 'pound'],
  '₵': ['GH₵', '₵', 'GHS', 'cedis', 'cedi'], '₦': ['₦', 'NGN', 'naira'], KES: ['KES', 'KSh', 'Ksh'], ZAR: ['ZAR', 'R'], '¥': ['¥', 'JPY', 'yen'], '₹': ['₹', 'INR', 'rupees'],
}).flatMap(([key, forms]) => forms.map((form) => [form, key]));
const oneOf = (xs) => xs.map((x) => x.replace(/\$/g, '\\$')).join('|');
const BEFORE = oneOf(CURRENCY.map(([f]) => f).filter((f) => !/^[a-z]/.test(f)));
const AFTER = oneOf(CURRENCY.map(([f]) => f).filter((f) => /^[a-z]|^[A-Z]{3}$|^[€£]$/.test(f)));
const SCALE = { k: 1e3, thousand: 1e3, m: 1e6, million: 1e6, bn: 1e9, b: 1e9, billion: 1e9 };
const NUMBER = new RegExp(`(?<![\\p{L}\\p{N}.]|\\p{Lu}-)(?:(${BEFORE})\\s?|x)?(\\d+(?:,\\d{3})*(?:\\.\\d+|,\\d{1,2}(?=\\s?(?:%|per ?cent|million|billion|[€£])))?)(?:\\s?(thousand|million|billion)\\b|(k|K|m|M|bn|b|B)(?![\\p{L}\\p{N}]))?(?:\\s?(%|per ?cent\\b)|\\s?(${AFTER})(?![\\p{L}\\p{N}]))?`, 'gu');

// Numbered-list markers count 1, 2, 3; a line that just starts with a number is a claim.
function withoutMarkers(text) {
  let last = 0;
  return text.split('\n').map((line) => {
    const m = line.match(/^\s*(\d+)[.)]\s+/);
    if (!m || (Number(m[1]) !== 1 && Number(m[1]) !== last + 1)) return line;
    last = Number(m[1]);
    return line.slice(m[0].length);
  }).join('\n');
}

// Each number with its magnitude, currency and percent sign, so 40 clients does not vouch for 40% or $40.
function numbers(text) {
  const plain = withoutMarkers(text)
    .replace(/[٠-٩۰-۹]/g, (c) => String(c.charCodeAt(0) & 15))
    .replace(/\b24\/7\b|\b\d+[DGgPp]\b/g, ' ')
    .replace(/\b(\d{1,2})\.(\d{2})(?=\s?[ap]\.?m\b)/gi, '$1:$2');
  return [...plain.matchAll(NUMBER)].map(([shown, before, digits, word, letter, percent, after]) => {
    const symbol = before || after;
    const currency = symbol ? CURRENCY.find(([f]) => f === symbol)[1] : '';
    // 30m is minutes or metres unless it is money.
    const scale = word ? SCALE[word] : letter && (letter !== 'm' || currency) ? SCALE[letter.toLowerCase()] : 1;
    const value = Number(/,\d{1,2}$/.test(digits) ? digits.replace(',', '.') : digits.replace(/,/g, ''));
    return { shown: shown.trim(), value: Math.round(value * scale * 1e6) / 1e6, currency, key: `${currency}${Math.round(value * scale * 1e6) / 1e6}${percent ? '%' : ''}` };
  });
}

// Quoted passages, and a quote mark that is opened and never closed. One or two quoted words are
// usually a term, not something somebody said.
function quoted(text) {
  const pairs = [`[“"„«]((?:(?!\\n\\s*\\n)[^“”"„«»])+)[“”"»]`, `[「『]([^」』]+)[」』]`, `‹([^›]+)›`,
    `(?<![\\p{L}\\p{N}])[‘'](?!\\d|[Tt]is\\b)((?:(?!\\n\\s*\\n)(?:[^‘’']|(?<=\\p{L})[’'](?=\\p{L})))+)[’'](?![\\p{L}\\p{N}])`];
  const found = [];
  let rest = text;
  for (const p of pairs) rest = rest.replace(new RegExp(p, 'gu'), (_, q) => (found.push(q.trim()), ' '));
  for (const m of rest.matchAll(/(?:[“„«]|(?<![\p{L}\p{N}])")([^\n]+)/gu)) found.push(m[1].trim());
  return found.filter((q) => words(q).length >= 3 || (q.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/gu) || []).length >= 4);
}

function spelled(text) {
  return [...text.matchAll(SPELLED)].map(([, ten, unit, small, percent]) => {
    const n = ten ? 20 + TENS.indexOf(ten.toLowerCase()) * 10 + (unit ? UNITS.indexOf(unit.toLowerCase()) : 0) : UNITS.indexOf(small.toLowerCase());
    return `${n}${percent ? '%' : ''}`;
  });
}

function checkSource(draft, notes) {
  const src = norm(notes);
  const known = new Set([...numbers(notes).map((n) => n.key), ...spelled(notes)]);
  // Notes often leave the currency off a large sum. A small bare number is as likely to count something else.
  const has = (n) => known.has(n.key) || (n.currency && n.value >= 1000 && known.has(String(n.value)));
  return {
    quotes: quoted(draft).filter((q) => !src.includes(norm(q).replace(/[.,!?;:]+$/, ''))),
    numbers: [...new Set(numbers(draft).filter((n) => !has(n)).map((n) => n.shown))],
  };
}

function voiceStats(text) {
  const w = words(text).length || 1;
  const s = sentences(text).filter((x) => words(x).length);
  const paras = text.split(/\n\s*\n/).filter((p) => p.trim());
  const lines = text.split('\n').filter((l) => l.trim());
  const per100 = (re) => ((text.match(re) || []).length * 100) / w;
  return {
    wordsPerSentence: w / (s.length || 1),
    sentencesPerParagraph: s.length / (paras.length || 1),
    emojiPer100Words: per100(/\p{Extended_Pictographic}/gu),
    dashesPer100Words: per100(/[–—]/g),
    contractionsPer100Words: per100(/\p{L}['’](?:s|t|re|ve|ll|d|m)\b/giu),
    questionShare: s.filter((x) => /\?["”']?$/.test(x)).length / (s.length || 1),
    listLineShare: lines.filter((l) => /^\s*(?:[-*•→]|\d+[.)])\s/.test(l)).length / (lines.length || 1),
  };
}

function compareVoice(draft, posts) {
  const mine = voiceStats(draft);
  const theirs = posts.map(voiceStats);
  const flags = [];
  if (posts.length >= MIN_POSTS) {
    for (const [metric, value] of Object.entries(mine)) {
      const xs = theirs.map((t) => t[metric]);
      const [min, max] = [Math.min(...xs), Math.max(...xs)];
      const slack = (xs.reduce((a, b) => a + b, 0) / xs.length) * 0.25;
      if (value > max + slack || value < min - slack) flags.push({ metric, draft: value, min, max, side: value > max ? 'above' : 'below' });
    }
  }
  return { posts: posts.length, enough: posts.length >= MIN_POSTS, flags };
}

function diff(draft, final) {
  const [a, b] = [sentences(draft), sentences(final)];
  const len = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) len[i][j] = a[i] === b[j] ? len[i + 1][j + 1] + 1 : Math.max(len[i + 1][j], len[i][j + 1]);
  const cut = [];
  const added = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) [i, j] = [i + 1, j + 1];
    else if (j >= b.length || (i < a.length && len[i + 1][j] > len[i][j + 1])) cut.push(a[i++]);
    else added.push(b[j++]);
  }
  const moved = cut.filter((x) => added.includes(x));
  return { unchanged: draft.trim() === final.trim(), cut: cut.filter((x) => !moved.includes(x)), added: added.filter((x) => !moved.includes(x)), moved };
}

const COMMON = new Set('the and but for with from that this these those was were are our your their his her its you they she him them have has had not who what when why how all any into about than then just'.split(' '));
const ideaWords = (s) => new Set(words(norm(s)).filter((w) => /\d/.test(w) || (w.length > 2 && !COMMON.has(w))));

function sameIdea(lines) {
  const same = [];
  const sets = lines.map(ideaWords);
  sets.forEach((x, i) => sets.slice(i + 1).forEach((y, k) => {
    const shared = [...x].filter((w) => y.has(w)).length;
    const overlap = shared / (x.size + y.size - shared || 1);
    if (overlap >= SAME_IDEA) same.push({ lines: [i + 1, i + k + 2], overlap: Math.round(overlap * 100) / 100 });
  }));
  return { hooks: lines.length, same };
}

function approvedPosts(dir) {
  const names = fs.readdirSync(dir).filter((f) => /\.(?:md|txt)$/i.test(f)).sort().reverse().slice(0, NEWEST);
  return names.map((f) => fs.readFileSync(path.join(dir, f), 'utf8')).filter((t) => t.trim());
}

const list = (title, xs) => (xs.length ? [title, ...xs.map((x) => `  - ${x}`)] : []);
const round = (n) => Math.round(n * 100) / 100;
const MODES = {
  source: { args: [2, Infinity], run: ([draft, ...notes]) => checkSource(draft, notes.join('\n')), bad: (r) => r.quotes.length || r.numbers.length,
    show: (r) => [...list('Not word for word in the notes (fix the wording, or drop the quote marks):', r.quotes), ...list('Numbers the notes do not have (ask, remove, or write the calculation into the notes):', r.numbers)] },
  voice: { args: [2, 2], bad: () => false,
    show: (r) => (r.enough ? list(`Outside the range of ${r.posts} approved posts:`, r.flags.map((f) => `${f.metric}: ${round(f.draft)}, theirs ${round(f.min)}-${round(f.max)} (${f.side})`)) : [`Only ${r.posts} approved post(s): too few to compare (need ${MIN_POSTS}).`]) },
  diff: { args: [2, 2], run: ([a, b]) => diff(a, b), bad: () => false,
    show: (r) => (r.unchanged ? ['Published exactly as drafted.'] : !r.cut.length && !r.added.length && !r.moved.length ? ['Same sentences; only the spacing or line breaks changed.'] : [...list('Cut:', r.cut), ...list('Added:', r.added), ...list('Moved:', r.moved)]) },
  hooks: { args: [1, 1], run: ([t]) => sameIdea(t.split('\n').map((l) => l.trim()).filter(Boolean)), bad: (r) => r.same.length,
    show: (r) => list('Same idea reworded; replace one with a different fact or moment:', r.same.map((s) => `lines ${s.lines.join(' and ')} (${Math.round(s.overlap * 100)}% shared words)`)) },
};

const read = (f) => fs.readFileSync(f === '-' ? 0 : f, 'utf8');

function main(argv) {
  const json = argv.includes('--json');
  const [name, ...rest] = argv.filter((a) => a !== '--json');
  const mode = Object.hasOwn(MODES, name || '') && MODES[name];
  if (!mode) return fail(`first argument must be one of: ${Object.keys(MODES).join(', ')}`);
  const unknown = rest.find((a) => a.startsWith('--'));
  if (unknown) return fail(`unknown option ${unknown}`);
  if (rest.length < mode.args[0] || rest.length > mode.args[1]) return fail(`wrong number of files for ${name}; see the top of this script`);
  let r;
  try {
    r = name === 'voice' ? compareVoice(read(rest[0]), approvedPosts(rest[1])) : mode.run(rest.map(read));
  } catch (e) {
    return fail(`cannot read ${e.path || 'input'}: ${e.code || e.message}`);
  }
  const shown = mode.show(r);
  process.stdout.write(json ? `${JSON.stringify(r, null, 2)}\n` : `${shown.length ? shown.join('\n') : `${name}: nothing to fix`}\n`);
  return mode.bad(r) ? 1 : 0;
}

function fail(msg) {
  process.stderr.write(`draft-evidence: ${msg}\n`);
  return 2;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));

module.exports = { norm, checkSource, compareVoice, diff, sameIdea };
