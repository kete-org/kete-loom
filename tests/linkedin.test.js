'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const DIR = path.join(__dirname, '..', 'skills', 'linkedin-content', 'scripts');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'kl-linkedin-'));
const run = (script, args, input) => spawnSync(process.execPath, [path.join(DIR, script), ...args], { encoding: 'utf8', input });
const files = (map) => {
  const dir = tmp();
  for (const [name, text] of Object.entries(map)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), text);
  }
  return (name) => path.join(dir, name);
};
const json = (r) => {
  assert.notStrictEqual(r.status, 2, r.stderr);
  return JSON.parse(r.stdout);
};

// post-metrics: the files LinkedIn really exports

test('post-metrics joins the two side-by-side top-post lists of a personal export', () => {
  const at = files({
    'top.csv': 'Maximum of 50 posts available to list,,,,,,\n,,,,,,\nPost URL,Post Publish Date,Engagements,,Post URL,Post Publish Date,Impressions\nhttps://l/a,1/2/2026,50,,https://l/b,1/3/2026,4000\nhttps://l/b,1/3/2026,40,,https://l/a,1/2/2026,1000\nhttps://l/c,1/4/2026,9,,https://l/d,1/5/2026,700\n',
  });
  const r = json(run('post-metrics.js', [at('top.csv'), '--json']));
  assert.deepStrictEqual(r.top.map((p) => [p.post, p.impressions, p.engagementRate]), [['https://l/a', 1000, 0.05], ['https://l/b', 4000, 0.01]]);
  assert.strictEqual(r.skipped.length, 2);
  assert.strictEqual(r.top[0].reactions, null, 'the split is unknown, not zero');
  assert.match(run('post-metrics.js', [at('top.csv')]).stdout, /only the top posts/i);
});

test('post-metrics finds the header under a description row and reads page exports', () => {
  const at = files({ 'page.csv': 'Aggregated data for all posts,,,,\nPost title,Impressions,Likes,Comments,Reposts\nLaunch,1000,30,10,10\n' });
  const r = json(run('post-metrics.js', [at('page.csv'), '--json']));
  assert.strictEqual(r.posts, 1);
  assert.strictEqual(r.top[0].engagementRate, 0.05);
});

test('post-metrics ranks groups by median so one viral post cannot carry a group', () => {
  const rows = ['a,1000,500,0,0,list', 'b,1000,10,0,0,list', 'c,1000,10,0,0,list', 'd,1000,40,0,0,story', 'e,1000,50,0,0,story', 'f,1000,60,0,0,story'];
  const at = files({ 'p.csv': `Title,Impressions,Reactions,Comments,Reposts,Hook\n${rows.join('\n')}\n` });
  const r = json(run('post-metrics.js', [at('p.csv'), '--json', '--group', 'hook']));
  assert.deepStrictEqual(r.groups[0].values.map((v) => [v.value, v.medianEngagementRate]), [['story', 0.05], ['list', 0.01]]);
  assert.strictEqual(r.medianEngagementRate, 0.045, 'an even count averages the two middle posts');
});

test('post-metrics compares with the previous period and says when it is too small to mean anything', () => {
  const at = files({
    'now.csv': 'Title,Impressions,Reactions,Comments\na,2000,40,0\nb,2000,40,0\n',
    'old.csv': 'Title,Impressions,Reactions,Comments\nc,1000,40,0\n',
  });
  const r = json(run('post-metrics.js', [at('now.csv'), '--previous', at('old.csv'), '--json']));
  assert.deepStrictEqual(r.change.medianImpressions, { previous: 1000, current: 2000, ratio: 2 });
  assert.strictEqual(r.change.medianEngagementRate.ratio, 0.5);
  assert.strictEqual(r.change.enoughForPatterns, false);
  assert.match(run('post-metrics.js', [at('now.csv'), '--previous', at('old.csv')]).stdout, /too few/i);
  assert.strictEqual(run('post-metrics.js', [at('now.csv'), '--previous', at('nope.csv')]).status, 2);
});

test('post-check warns on comment-gates anywhere in a post, not on an ordinary use of the word', () => {
  const rules = (t) => json(run('post-check.js', ['-', '--json'], t)).issues.map((i) => i.rule);
  assert.ok(rules('We wrote a guide.\n\nComment "GUIDE" and I will send it over.\n\nMore below.').includes('engagement-bait'));
  assert.ok(rules('Good guide.\n\nDM me PRICING and you get the sheet.').includes('engagement-bait'));
  assert.ok(!rules('One comment changed how we price. I reply to every comment and I will keep doing it.').includes('engagement-bait'));
});

// draft-evidence: is it theirs, is it true to the source

test('draft-evidence source fails on altered quotes and on numbers the source does not have', () => {
  const at = files({
    'notes.md': 'Deploys took twenty-two minutes, now 9. Cost was $18k. Ama said "we stopped watching the progress bar".',
    'good.txt': 'Deploys took 22 minutes. Now 9.\n\n$18,000 saved.\n\n1. “We stopped watching the progress bar”\n2. Done\n',
    'bad.txt': 'Deploys are 37% faster.\n\nAma said "we no longer watch the progress bar".\n',
  });
  assert.strictEqual(run('draft-evidence.js', ['source', at('good.txt'), at('notes.md')]).status, 0, run('draft-evidence.js', ['source', at('good.txt'), at('notes.md')]).stdout);
  const bad = run('draft-evidence.js', ['source', at('bad.txt'), at('notes.md'), '--json']);
  assert.strictEqual(bad.status, 1);
  assert.deepStrictEqual(JSON.parse(bad.stdout), { quotes: ['we no longer watch the progress bar'], numbers: ['37%'] });
});

test('draft-evidence source does not accept a number for a different unit, or part of a bigger number', () => {
  const at = files({ 'n.md': 'We have 40 clients and 1200 users.', 'd.txt': 'Churn fell 40%. We have 200 users and 40 clients.' });
  assert.deepStrictEqual(JSON.parse(run('draft-evidence.js', ['source', at('d.txt'), at('n.md'), '--json']).stdout).numbers, ['40%', '200']);
});

test('draft-evidence voice flags drift from approved posts and stays quiet on fewer than three', () => {
  const own = 'We cut the form. It was too long. Nobody finished it.\n\nI asked five clients why. They all said the same thing.\n';
  const at = files({ 'ok/1.md': own, 'ok/2.md': own + '\nIt took a week.\n', 'ok/3.md': 'I was wrong about pricing. We raised it anyway. Two people left.\n', 'few/1.md': own, 'draft.txt': `${'This sentence goes on and on with many extra words that this person would never in their life put in one line of a post 🚀 '.repeat(2)}.\n` });
  const far = json(run('draft-evidence.js', ['voice', at('draft.txt'), at('ok'), '--json']));
  assert.strictEqual(far.posts, 3);
  assert.ok(far.flags.some((f) => f.metric === 'wordsPerSentence' && f.side === 'above'));
  assert.ok(far.flags.some((f) => f.metric === 'emojiPer100Words'));
  assert.deepStrictEqual(json(run('draft-evidence.js', ['voice', at('ok/1.md'), at('ok'), '--json'])).flags, []);
  const few = run('draft-evidence.js', ['voice', at('draft.txt'), at('few')]);
  assert.strictEqual(few.status, 0);
  assert.match(few.stdout, /too few/i);
});

test('draft-evidence diff lists what the person cut, added and moved', () => {
  const at = files({ 'd.txt': 'One stays.\nTwo is cut.\nThree moves.\nFour stays.\n', 'f.txt': 'Three moves.\nOne stays.\nFour stays.\nFive is new.\n' });
  const r = json(run('draft-evidence.js', ['diff', at('d.txt'), at('f.txt'), '--json']));
  assert.deepStrictEqual([r.cut, r.added, r.moved], [['Two is cut.'], ['Five is new.'], ['Three moves.']]);
  assert.strictEqual(json(run('draft-evidence.js', ['diff', at('d.txt'), at('d.txt'), '--json'])).unchanged, true);
});

test('draft-evidence hooks fails when two openings are one idea reworded', () => {
  const same = 'Our deploy took 47 minutes last March\nLast March our deploy took 47 minutes flat\nAn intern asked why we wait for builds\n';
  const r = run('draft-evidence.js', ['hooks', '-', '--json'], same);
  assert.strictEqual(r.status, 1);
  assert.deepStrictEqual(JSON.parse(r.stdout).same.map((p) => p.lines), [[1, 2]]);
  assert.strictEqual(run('draft-evidence.js', ['hooks', '-'], 'Our deploy took 47 minutes\nAn intern asked why we wait\nWe paid for a progress bar\n').status, 0);
});

test('draft-evidence exits 2 on bad usage', () => {
  for (const args of [[], ['nope', 'x'], ['source', '-'], ['voice', '-', path.join(tmp(), 'missing')], ['hooks', '-', '--what']]) assert.strictEqual(run('draft-evidence.js', args, 'x').status, 2, args.join(' '));
});

// review-gate: the critic finds, the script decides

const RULES = '# Rules\n- R-001 | severe | Never open with a question | from: edit 2026-12-01\n- R-002 | mild | No emoji | from: posts\n- R-003 | severe | retired: Old rule | from: edit\n- P-004 | severe | Only proposed | from: edit\n';
const verdict = (...issues) => JSON.stringify({ issues });
function gate(setup) {
  const at = files({ 'rules.md': RULES, 'draft.txt': 'Ever wondered why?\nIt works 🚀 now.\n', ...setup });
  return { at, go: (v, draft = 'draft.txt') => {
    fs.writeFileSync(at('v.json'), v);
    return run('review-gate.js', [at(draft), at('v.json'), '--rules', at('rules.md'), '--state', at('state.json'), '--json']);
  } };
}

test('review-gate takes severity from the rules, not from the critic', () => {
  const { go } = gate({});
  const r = go(verdict({ rule: 'R-001', severity: 'mild', quote: 'Ever wondered why?', problem: 'question' }, { rule: 'general', severity: 'severe', quote: 'now', problem: 'taste' }, { rule: 'R-002', severity: 'severe', quote: '🚀', problem: 'emoji' }));
  assert.strictEqual(r.status, 1, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.deepStrictEqual([out.action, out.severe, out.mild, out.round], ['revise', 1, 2, 1]);
});

test('review-gate always treats a false or unsafe statement as severe', () => {
  for (const rule of ['truth', 'off-limits']) assert.strictEqual(JSON.parse(gate({}).go(verdict({ rule, severity: 'mild', quote: 'It works', problem: 'not in the notes' })).stdout).severe, 1);
});

test('review-gate sets aside mild findings whose quote is not in the draft, but never a severe one', () => {
  for (const rule of ['truth', 'R-001']) {
    const { go, at } = gate({});
    const r = go(verdict({ rule, quote: 'words never written', problem: 'x' }));
    assert.strictEqual(r.status, 2);
    assert.match(r.stderr, /quote/);
    assert.ok(!fs.existsSync(at('state.json')));
  }
  const out = JSON.parse(gate({}).go(verdict({ rule: 'general', quote: 'words never written', problem: 'x' }, { rule: 'R-002', quote: '', problem: 'x' })).stdout);
  assert.deepStrictEqual([out.action, out.severe, out.mild, out.unproven.length], ['pass', 0, 0, 2]);
});

test('review-gate stops after three failed rounds and stays stopped', () => {
  const bad = (n) => verdict({ rule: 'R-001', quote: 'Ever wondered', problem: `q${n}` });
  const { go } = gate({ 'd2.txt': 'Ever wondered how?', 'd3.txt': 'Ever wondered who?', 'd4.txt': 'A plain start.' });
  assert.deepStrictEqual([go(bad(1)).status, go(bad(2), 'd2.txt').status, go(bad(3), 'd3.txt').status], [1, 1, 3]);
  const fourth = go(verdict(), 'd4.txt');
  assert.strictEqual(fourth.status, 3);
  assert.match(fourth.stderr, /already/);
});

test('review-gate refuses to judge an unchanged draft again', () => {
  const { go, at } = gate({});
  assert.strictEqual(go(verdict({ rule: 'R-001', quote: 'Ever wondered', problem: 'q' })).status, 1);
  const again = go(verdict());
  assert.strictEqual(again.status, 2);
  assert.match(again.stderr, /unchanged/);
  assert.strictEqual(JSON.parse(fs.readFileSync(at('state.json'), 'utf8')).rounds.length, 1);
});

test('review-gate does not read a chatty or broken answer as a pass', () => {
  for (const v of ['Looks good to me!', '{}', '{"issues":"none"}', '{"issues":[null]}', '{"issues":[{"quote":"x"}]}']) {
    const { go, at } = gate({});
    assert.strictEqual(go(v).status, 2, v);
    assert.ok(!fs.existsSync(at('state.json')), 'a broken answer does not use up a round');
  }
  assert.strictEqual(gate({}).go('Here you go:\n```json\n{"issues":[]}\n```\n').status, 0);
});

test('review-gate will not continue from a damaged state file', () => {
  const { go } = gate({ 'state.json': '{"rounds":' });
  assert.strictEqual(go(verdict()).status, 2);
});

test('review-gate matches a quote that differs only in quote marks, end punctuation, bullets or accents', () => {
  const draft = 'We grew 40% in a month.\n\n- caf\u00e9 first\n- then the bar\n';
  for (const quote of ['We grew 40%...', 'We grew 40%.', '"We grew 40% in a month."', 'cafe\u0301 first then the bar', '\u201cWe grew\u2026\u201d']) {
    const { go } = gate({ 'd.txt': draft });
    assert.strictEqual(go(verdict({ rule: 'truth', quote, problem: 'x' }), 'd.txt').status, 1, quote);
  }
});

test('review-gate refuses an answer it has already counted', () => {
  const v = verdict({ rule: 'general', quote: 'It works', problem: 'a' }, { rule: 'R-001', quote: 'Ever wondered why?', problem: 'b' });
  const { go } = gate({ 'd2.txt': 'Ever wondered why? It works well.', 'd3.txt': 'Ever wondered why? Fine.' });
  assert.strictEqual(go(v).status, 1);
  assert.strictEqual(go(v, 'd2.txt').status, 1, 'the same problems, still there, are a real second round');
  const r = go(v, 'd3.txt');
  assert.strictEqual(r.status, 2);
  assert.match(r.stderr, /already counted/);
});

test('review-gate refuses rule ids it does not know instead of calling them mild', () => {
  for (const rule of ['off limits', 'truth: number', 'R-001, R-002', 'R-1', 'P-004', 'R-003']) assert.strictEqual(gate({}).go(verdict({ rule, quote: 'It works', problem: 'x' })).status, 2, rule);
  const { at } = gate({ 'v.json': verdict({ rule: 'R-001', quote: 'It works', problem: 'x' }) });
  assert.strictEqual(run('review-gate.js', [at('draft.txt'), at('v.json'), '--state', at('s.json')]).status, 2, 'an R- id needs --rules');
});

test('review-gate reads hand-edited rules or says which line it cannot read', () => {
  const v = (id) => verdict({ rule: id, quote: 'It works', problem: 'x' });
  for (const line of ['* R-005 | severe | No x', '- **R-005** | severe | No x', 'R-005 | Severe | No x', '- R-005 | severe | Retired people are our readers, never mock them']) assert.strictEqual(gate({ 'rules.md': `${line}\n` }).go(v('R-005')).status, 1, line);
  const r = gate({ 'rules.md': '- R-005 | severe (user said so) | No x\n' }).go(verdict());
  assert.strictEqual(r.status, 2);
  assert.match(r.stderr, /R-005/);
  assert.strictEqual(gate({ 'rules.md': 'R-002 replaced R-001 in December, see PR-12.\n- R-005 | severe | No x\n' }).go(v('R-005')).status, 1);
});

test('review-gate does not fall back to an example when the real answer is broken', () => {
  assert.strictEqual(gate({}).go('Shape:\n```json\n{"issues":[]}\n```\nAnswer:\n```json\n{"issues":[{"rule":"truth","quote":"It works","problem":"x"},]}\n```\n').status, 2);
  assert.strictEqual(gate({}).go('{"issues":[{"rule":"truth","quote":"It works","problem":"x"}]}\nFormat:\n```json\n{"issues":[]}\n```\n').status, 2);
});

const src = (draft, notes) => {
  const at = files({ 'd.txt': draft, 'n.md': notes });
  return JSON.parse(run('draft-evidence.js', ['source', at('d.txt'), at('n.md'), '--json']).stdout);
};

test('draft-evidence source tells magnitudes and currencies apart', () => {
  for (const [draft, notes] of [['We made $3 million.', '3 clients'], ['We made $3m.', '3 clients'], ['It cost \u20ac40.', 'It cost $40.'], ['It cost $40.', '40 clients'], ['A x10 result', 'none'], ['\u20ac40,000', '$40k'], ['12,15 people', '12 people'], ['We paid KSh500.', 'none'], ['Down 12,5 %', '12 clients and 5% off'], ['40. That is how many we lost.', 'none'], ['\u0664\u0660 clients', 'none']]) assert.strictEqual(src(draft, notes).numbers.length, 1, draft);
  for (const [draft, notes] of [['We made $1.2M.', 'revenue 1.2 million dollars'], ['$3m', '$3 million'], ['GHS 500', '500 cedis'], ['Open 24/7 on 5G with GPT-5', 'none'], ['At 9:30am', 'at 9.30 am'], ['$40,000', 'spent 40k'], ['$1.2M', '1.2 million'], ['12,15 and 20 people', '12, 15 and 20 people'], ['1. One\n2. Two\n3. Three', 'none'], ['12.5%', '12,5 %']]) assert.deepStrictEqual(src(draft, notes).numbers, [], draft);
});

test('draft-evidence source checks quotes in other quote marks, across a line break, and left open', () => {
  for (const q of ['\u201eWir haben alles verloren\u201c', '\u2039nous avons tout perdu\u203a', "'we lost it all'", '\u2018we didn\u2019t lose it all\u2019', '"we lost\nit all"', '\u300c\u79c1\u305f\u3061\u306f\u8ca0\u3051\u305f\u300d', 'She said \u201cwe lost it all']) assert.strictEqual(src(q, 'nothing here').quotes.length, 1, q);
  assert.deepStrictEqual(src("It's the team's call and we don't mind. A 5\" pipe.", 'a 5" pipe').quotes, []);
  assert.deepStrictEqual(src("Back in the '90s we did it. The users' needs came first. 'Tis the clients' work.", 'none').quotes, []);
  assert.deepStrictEqual(src('\u2018we didn\u2019t lose it all\u2019', "we didn't lose it all").quotes, []);
});

test('draft-evidence diff reports a cut emoji line, and says when only spacing changed', () => {
  const at = files({ 'a.txt': 'One.\n\ud83d\ude80\nTwo.', 'b.txt': 'One.\nTwo.', 'c.txt': 'One.\n\nTwo.' });
  assert.deepStrictEqual(json(run('draft-evidence.js', ['diff', at('a.txt'), at('b.txt'), '--json'])).cut, ['\ud83d\ude80']);
  assert.match(run('draft-evidence.js', ['diff', at('b.txt'), at('c.txt')]).stdout, /spacing/);
});

test('post-metrics leaves out rows it cannot read and says why, instead of guessing', () => {
  const at = files({ 'p.csv': 'Title,Views,Impressions,Reactions,Comments\nok,40,2 000,20.0,3\neuro,40,1.234,100,20\nshift,40,1,234,20,3\nblank,40,1000,,1\nna,40,1000,N/A,1\nTotal,200,9000,99,9\n' });
  const r = json(run('post-metrics.js', [at('p.csv'), '--json']));
  assert.deepStrictEqual(r.top.map((p) => [p.post, p.impressions, p.engagementRate]), [['ok', 2000, 0.0115]]);
  assert.strictEqual(r.skipped.length, 5);
  const text = run('post-metrics.js', [at('p.csv')]).stdout;
  for (const why of [/1\.234/, /blank: .*reactions/, /shift: .*more cells/]) assert.match(text, why);
});

test('post-metrics names the engagement figure it used and will not compare different ones', () => {
  const at = files({ 'top.csv': 'Post URL,Post Publish Date,Engagements,,Post URL,Post Publish Date,Impressions\na,1/2/2026,50,,a,1/2/2026,1000\nb,1/2/2026,5,,c,1/2/2026,900\n', 'page.csv': 'Title,Impressions,Reactions,Comments\nx,100,1,1\n' });
  const text = run('post-metrics.js', [at('top.csv')]).stdout;
  assert.match(text, /engagements \/ impressions/);
  assert.match(text, /c: no engagements/);
  const r = run('post-metrics.js', [at('top.csv'), '--previous', at('page.csv')]);
  assert.strictEqual(r.status, 2);
  assert.match(r.stderr, /differently/);
  assert.match(run('post-metrics.js', [at('top.csv'), '--group', 'hook']).stderr, /one table/);
});

test('post-check: articles, ordinary capitals, sic and apostrophes', () => {
  assert.strictEqual(run('post-check.js', ['-', '--kind', 'article'], `${'A sentence in an article. '.repeat(200)}\n`).status, 0);
  const rules = (t, ...a) => json(run('post-check.js', ['-', '--json', ...a], t)).issues.map((i) => i.rule);
  for (const t of ['Reply within an hour.', 'My blood type AB. Fine.', 'I type SQL all day.', 'I left a comment "nice" and moved on.', 'Never hit reply ALL.', 'Drop SQL and learn to talk.', 'Type "exit" to quit.']) assert.ok(!rules(t).includes('engagement-bait'), t);
  for (const t of ['\ud83d\udc47 Comment GUIDE', '- Comment GUIDE', 'Comment: GUIDE\n\nMore.', 'Drop GUIDE in the comments and wait.', 'Want it? Just comment "guide" and I send it.']) assert.ok(rules(t).includes('engagement-bait'), t);
  assert.ok(!rules('He wrote "teh [sic] end".').includes('placeholder'));
  const at = files({ 'v.md': '- **Words I would never use:** won\'t, delve.\n' });
  assert.strictEqual(rules('I won\u2019t delve.', '--voice', at('v.md')).filter((r) => r === 'voice').length, 2);
});
