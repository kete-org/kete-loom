'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync, execFileSync } = require('child_process');

const SKILLS = path.join(__dirname, '..', 'skills');
const SCAN = path.join(SKILLS, 'security-review', 'scripts', 'scan-secrets.js');
const DETECT = path.join(SKILLS, 'verification-loop', 'scripts', 'detect-checks.js');
const RECEIPT = path.join(SKILLS, 'verification-loop', 'scripts', 'receipt.js');
const KEY = `sk_live_${'a'.repeat(40)}`;

function tmp() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'kl-scripts-'));
}

function scan(args, cwd) {
  return spawnSync(process.execPath, [SCAN, ...args], { cwd, encoding: 'utf8' });
}

test('scanner flags a key behind a process.env fallback', () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'a.js'), `const k = process.env.PAYSTACK_SECRET || "${KEY}";\n`);
  const r = scan(['a.js'], dir);
  assert.strictEqual(r.status, 1, r.stdout);
  assert.match(r.stdout, /Paystack secret key/);
});

test('scanner still ignores placeholders', () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'a.js'), 'const password = "<your-password>";\nconst api_key = "${API_KEY}";\n');
  assert.strictEqual(scan(['a.js'], dir).status, 0);
});

test('scanner finds modified tracked files when run from a subfolder', () => {
  const repo = tmp();
  const git = (...a) => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...a], { cwd: repo });
  fs.mkdirSync(path.join(repo, 'sub'));
  fs.writeFileSync(path.join(repo, 'sub', 'a.js'), 'x\n');
  git('init', '-q');
  git('add', '.');
  git('commit', '-qm', 'init');
  fs.writeFileSync(path.join(repo, 'sub', 'a.js'), `k = "${KEY}"\n`);
  const r = scan([], path.join(repo, 'sub'));
  assert.strictEqual(r.status, 1, r.stdout);
});

test('detect-checks runs bun scripts with "bun run"', () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ scripts: { build: 'tsc', test: 'vitest' } }));
  fs.writeFileSync(path.join(dir, 'bun.lock'), '');
  const out = JSON.parse(spawnSync(process.execPath, [DETECT, dir], { encoding: 'utf8' }).stdout);
  assert.deepStrictEqual(out.checks.map((c) => c.command), ['bun run build', 'bun run test']);
});

// A repository with one commit, and a check that counts its own runs in an ignored file.
function receiptRepo() {
  const repo = tmp();
  const git = (...a) => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...a], { cwd: repo, encoding: 'utf8' });
  git('init', '-q');
  fs.writeFileSync(path.join(repo, '.gitignore'), 'runs.txt\nfail\n');
  fs.writeFileSync(path.join(repo, 'a.txt'), 'one\n');
  fs.writeFileSync(path.join(repo, 'check.js'), "const fs = require('fs');\nfs.appendFileSync('runs.txt', 'x');\nif (process.argv[2] === 'write') fs.writeFileSync('made.txt', 'x');\nprocess.exit(fs.existsSync('fail') ? 4 : 0);\n");
  git('add', '.');
  git('commit', '-qm', 'init');
  const receipt = (mode, args = [], opts = []) =>
    spawnSync(process.execPath, [RECEIPT, mode, ...opts, '--', process.execPath, 'check.js', ...args], { cwd: repo, encoding: 'utf8' });
  const runs = () => (fs.existsSync(path.join(repo, 'runs.txt')) ? fs.readFileSync(path.join(repo, 'runs.txt'), 'utf8').length : 0);
  return { repo, git, receipt, runs };
}

test('receipt reuses a pass on an unchanged tree', () => {
  const { receipt, runs } = receiptRepo();
  assert.strictEqual(receipt('check').status, 1, 'no receipt yet');
  assert.strictEqual(receipt('run').status, 0);
  const again = receipt('run');
  assert.strictEqual(again.status, 0, again.stderr);
  assert.match(again.stdout, /reused/);
  assert.strictEqual(runs(), 1);
  assert.strictEqual(receipt('check').status, 0);
});

test('receipt still stands after the tested changes are committed', () => {
  const { repo, git, receipt } = receiptRepo();
  fs.writeFileSync(path.join(repo, 'a.txt'), 'two\n');
  receipt('run');
  git('commit', '-qam', 'change');
  assert.strictEqual(receipt('check').status, 0);
});

test('receipt does not cover an edit, even one of the same size', () => {
  const { repo, receipt } = receiptRepo();
  receipt('run');
  assert.strictEqual(receipt('check').status, 0);
  fs.writeFileSync(path.join(repo, 'a.txt'), 'two\n');
  assert.strictEqual(receipt('check').status, 1);
});

test('receipt does not cover a new untracked file', () => {
  const { repo, receipt } = receiptRepo();
  receipt('run');
  assert.strictEqual(receipt('check').status, 0);
  fs.writeFileSync(path.join(repo, 'new.txt'), 'x');
  assert.strictEqual(receipt('check').status, 1);
});

test('receipt sees edits to a tracked file that is also ignored', () => {
  const { repo, git, receipt } = receiptRepo();
  fs.writeFileSync(path.join(repo, '.gitignore'), 'runs.txt\nfail\nforced.txt\n');
  fs.writeFileSync(path.join(repo, 'forced.txt'), 'one\n');
  git('add', '-f', 'forced.txt');
  receipt('run');
  assert.strictEqual(receipt('check').status, 0);
  fs.writeFileSync(path.join(repo, 'forced.txt'), 'changed\n');
  assert.strictEqual(receipt('check').status, 1);
});

test('receipt does not cover a different command', () => {
  const { receipt } = receiptRepo();
  receipt('run');
  assert.strictEqual(receipt('check').status, 0);
  assert.strictEqual(receipt('check', ['other']).status, 1);
});

test('receipt passes on the exit code of a failed check and never reuses it', () => {
  const { repo, receipt, runs } = receiptRepo();
  fs.writeFileSync(path.join(repo, 'fail'), '');
  assert.strictEqual(receipt('run').status, 4);
  assert.strictEqual(receipt('check').status, 1);
  receipt('run');
  assert.strictEqual(runs(), 2);
});

test('receipt --again reruns, and a failure replaces the earlier pass', () => {
  const { repo, receipt, runs } = receiptRepo();
  receipt('run');
  fs.writeFileSync(path.join(repo, 'fail'), '');
  assert.strictEqual(receipt('run', [], ['--again']).status, 4);
  assert.strictEqual(runs(), 2);
  assert.strictEqual(receipt('check').status, 1);
});

test('receipt is not recorded when the check changes the tree', () => {
  const { receipt } = receiptRepo();
  const r = receipt('run', ['write']);
  assert.strictEqual(r.status, 0);
  assert.match(r.stdout, /not recorded/);
  assert.strictEqual(receipt('check', ['write']).status, 1);
});

test('receipt drops the earlier pass when a rerun fails and changes files', () => {
  const { repo, receipt } = receiptRepo();
  receipt('run', ['write']); // creates made.txt
  receipt('run', ['write']); // recorded: nothing changes any more
  assert.strictEqual(receipt('check', ['write']).status, 0);
  fs.writeFileSync(path.join(repo, 'check.js'), fs.readFileSync(path.join(repo, 'check.js'), 'utf8').replace("'made.txt', 'x'", "'made.txt', fs.existsSync('fail') ? 'y' : 'x'"));
  receipt('run', ['write']);
  fs.writeFileSync(path.join(repo, 'fail'), '');
  assert.strictEqual(receipt('run', ['write'], ['--again']).status, 4);
  fs.writeFileSync(path.join(repo, 'made.txt'), 'x');
  assert.strictEqual(receipt('check', ['write']).status, 1);
});

test('receipt ignores planning files', () => {
  const { repo, receipt } = receiptRepo();
  receipt('run');
  fs.mkdirSync(path.join(repo, '.planning'));
  fs.writeFileSync(path.join(repo, '.planning', 'STATE.md'), 'Phase: 2\n');
  assert.strictEqual(receipt('check').status, 0);
});

test('receipt ignores the handoff note', () => {
  const { repo, receipt } = receiptRepo();
  receipt('run');
  fs.mkdirSync(path.join(repo, '.handoff'));
  fs.writeFileSync(path.join(repo, '.handoff', 'main.md'), 'Next: 4\n');
  assert.strictEqual(receipt('check').status, 0);
});

test('receipt leaves the index, the working tree and the object store alone', () => {
  const { repo, git, receipt } = receiptRepo();
  fs.writeFileSync(path.join(repo, 'staged.txt'), 'x');
  git('add', 'staged.txt');
  fs.writeFileSync(path.join(repo, 'loose.txt'), 'y');
  const state = () => [git('status', '--porcelain'), git('ls-files', '-s'), git('count-objects')];
  const before = state();
  receipt('run');
  assert.deepStrictEqual(state(), before);
});

test('receipt treats a damaged record as no record', () => {
  const { repo, receipt } = receiptRepo();
  receipt('run');
  const dir = path.join(repo, '.git', 'kete-loom', 'receipts');
  for (const f of fs.readdirSync(dir)) fs.writeFileSync(path.join(dir, f), '{');
  assert.strictEqual(receipt('check').status, 1);
});

test('receipt explains bad usage, a missing program and a folder outside git', () => {
  const { repo, receipt } = receiptRepo();
  const call = (args, cwd) => spawnSync(process.execPath, [RECEIPT, ...args], { cwd, encoding: 'utf8' });
  assert.strictEqual(call(['run'], repo).status, 2);
  assert.strictEqual(call(['nope', '--', 'x'], repo).status, 2);
  assert.strictEqual(call(['run', '--', 'kl-no-such-program'], repo).status, 127);
  const outside = call(['run', '--', process.execPath, '-v'], tmp());
  assert.strictEqual(outside.status, 2);
  assert.match(outside.stderr, /git/i);
  assert.strictEqual(receipt('check').status, 1);
});

const MOMO = require(path.join(SKILLS, 'mtn-momo-integration', 'scripts', 'sandbox-setup.js'));

function fakeFetch(responses) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    const [status, body] = responses.shift();
    return { status, text: async () => (body === undefined ? '' : JSON.stringify(body)) };
  };
  return { calls, fetchImpl };
}

test('momo sandbox-setup creates a user and key, then checks the token', async () => {
  const { calls, fetchImpl } = fakeFetch([[201], [201, { apiKey: 'k123' }], [200, { access_token: 't', expires_in: 3600 }]]);
  const r = await MOMO.setup({ subscriptionKey: 'sub', callbackHost: 'pay.example.com', fetchImpl, uuid: () => 'u-1' });
  assert.deepStrictEqual(r, { apiUser: 'u-1', apiKey: 'k123', expiresIn: 3600 });
  assert.strictEqual(calls[0].url, 'https://sandbox.momodeveloper.mtn.com/v1_0/apiuser');
  assert.strictEqual(calls[0].init.headers['x-reference-id'], 'u-1');
  assert.deepStrictEqual(JSON.parse(calls[0].init.body), { providerCallbackHost: 'pay.example.com' });
  assert.strictEqual(calls[1].url, 'https://sandbox.momodeveloper.mtn.com/v1_0/apiuser/u-1/apikey');
  assert.strictEqual(calls[2].url, 'https://sandbox.momodeveloper.mtn.com/collection/token/');
  assert.strictEqual(calls[2].init.headers.authorization, `Basic ${Buffer.from('u-1:k123').toString('base64')}`);
  assert.strictEqual(calls[2].init.body, undefined, 'token call must have no body');
});

test('momo sandbox-setup reports API errors and rejects bad input', async () => {
  const { fetchImpl } = fakeFetch([[401, { message: 'Access denied due to invalid subscription key' }]]);
  await assert.rejects(MOMO.setup({ subscriptionKey: 'bad', callbackHost: 'pay.example.com', fetchImpl }), /returned 401: .*invalid subscription key/);
  await assert.rejects(MOMO.setup({ callbackHost: 'pay.example.com', fetchImpl }), /MOMO_SUBSCRIPTION_KEY/);
  for (const host of ['https://pay.example.com', 'pay.example.com/cb', '10.0.0.1', 'localhost']) {
    assert.throws(() => MOMO.parseArgs(['--callback-host', host]), /bare hostname/, host);
  }
  assert.throws(() => MOMO.parseArgs(['--callback-host', 'pay.example.com', '--product', 'loans']), /--product/);
});

const CONTRAST = path.join(SKILLS, 'design-system', 'scripts', 'contrast.js');
const AUDIT = path.join(SKILLS, 'design-system', 'scripts', 'token-audit.js');
const Contrast = require(CONTRAST);
const node = (script, args) => spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' });

test('contrast gives the WCAG ratio for black on white and flags #777 on white', () => {
  const r = node(CONTRAST, ['--json', '#000/#fff', '#777777/#ffffff']);
  assert.strictEqual(r.status, 1, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.deepStrictEqual(out.results.map((x) => x.ratio), [21, 4.47]);
  assert.strictEqual(out.failing, 1);
});

test('contrast reads oklch, hsl triples and translucent colours', () => {
  const hex = (c) => Contrast.parseColor(c).rgb.map((x) => Math.round(x * 255).toString(16).padStart(2, '0')).join('');
  assert.strictEqual(hex('oklch(0.627 0.194 149.214)'), '00a63e'); // Tailwind 4 green-600
  assert.strictEqual(hex('0 0% 100%'), 'ffffff');
  const half = Contrast.ratio(Contrast.parseColor('rgb(0 0 0 / 50%)'), Contrast.parseColor('#fff'));
  assert.ok(half > 3.9 && half < 4.1, String(half));
  assert.strictEqual(Contrast.parseColor('#zz'), null);
});

test('contrast resolves token pairs from a CSS file and its dark scope', () => {
  const dir = tmp();
  const css = path.join(dir, 't.css');
  fs.writeFileSync(css, ':root{--gray-900:#111827;--bg:#fff;--text:var(--gray-900)}\n.dark{--bg:#111827;--text:#f9fafb}\n@media (prefers-color-scheme: dark){:root{--bg:#000;--text:var(--missing, #fff)}}\n');
  const light = JSON.parse(node(CONTRAST, ['--json', '--css', css, '--text/--bg']).stdout).results[0];
  assert.deepStrictEqual([light.fg, light.bg], ['#111827', '#fff']);
  const dark = JSON.parse(node(CONTRAST, ['--json', '--css', css, '--scope', '.dark', '--text/--bg']).stdout).results[0];
  assert.deepStrictEqual([dark.fg, dark.bg], ['#f9fafb', '#111827']);
  const media = JSON.parse(node(CONTRAST, ['--json', '--css', css, '--scope', '@media (prefers-color-scheme: dark) :root', '--text/--bg']).stdout).results[0];
  assert.deepStrictEqual([media.fg, media.bg], ['#fff', '#000']);
});

test('contrast exits 2 on an unknown token, scope or option', () => {
  const dir = tmp();
  const css = path.join(dir, 't.css');
  fs.writeFileSync(css, ':root{--bg:#fff}\n');
  assert.strictEqual(node(CONTRAST, ['--css', css, '--nope/--bg']).status, 2);
  assert.strictEqual(node(CONTRAST, ['--css', css, '--scope', '.dark', '#000/--bg']).status, 2);
  assert.strictEqual(node(CONTRAST, ['--bogus', '#000/#fff']).status, 2);
  assert.strictEqual(node(CONTRAST, []).status, 2);
});

test('every accent in the product-directions table passes 4.5:1 with white', () => {
  const table = fs.readFileSync(path.join(SKILLS, 'design-system', 'references', 'product-directions.md'), 'utf8');
  const rows = table.split('\n').filter((l) => l.startsWith('| ') && !l.startsWith('| Category') && !l.startsWith('|---'));
  assert.ok(rows.length >= 20, `only ${rows.length} rows parsed`);
  const accents = rows.flatMap((l) => [...l.matchAll(/`(#[0-9a-f]{6})`/gi)].map((m) => m[1]));
  assert.strictEqual(accents.length, rows.length, 'one accent per row');
  for (const a of accents) {
    const r = Contrast.ratio(Contrast.parseColor('#ffffff'), Contrast.parseColor(a));
    assert.ok(r >= 4.5, `${a} is ${r.toFixed(2)}:1`);
  }
});

test('token-audit counts raw values, groups near-duplicates and skips tokens and vendor folders', () => {
  const dir = tmp();
  fs.mkdirSync(path.join(dir, 'src'));
  fs.mkdirSync(path.join(dir, 'node_modules'));
  fs.writeFileSync(path.join(dir, 'src', 'a.css'), ':root{--brand:#123456}\n.a{color:#1f2937;padding:13px;font-size:14px;z-index:9999;margin:0}\n.b{color:#1e293b}\n');
  fs.writeFileSync(path.join(dir, 'src', 'b.tsx'), '<div className="p-[13px] bg-[#1F2937]"><a href="#top">x</a></div>\n');
  fs.writeFileSync(path.join(dir, 'node_modules', 'v.css'), '.v{color:#abcdef}\n');
  const r = node(AUDIT, [dir, '--json']);
  assert.strictEqual(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.strictEqual(out.filesScanned, 2);
  const colours = Object.fromEntries(out.kinds.colour.values.map((v) => [v.value, v.count]));
  assert.deepStrictEqual(colours, { '#1f2937': 2, '#1e293b': 1 });
  assert.deepStrictEqual(out.colourClusters, [['#1f2937', '#1e293b']]);
  assert.deepStrictEqual(out.kinds.spacing.values.map((v) => [v.value, v.count]), [['13px', 2]]);
  assert.deepStrictEqual(out.kinds['z-index'].values.map((v) => v.value), ['9999']);
});

test('token-audit says when it scanned nothing and rejects bad arguments', () => {
  const dir = tmp();
  const r = node(AUDIT, [dir]);
  assert.strictEqual(r.status, 0);
  assert.match(r.stdout, /No style-bearing files were scanned/);
  assert.strictEqual(node(AUDIT, ['--bogus']).status, 2);
  assert.strictEqual(node(AUDIT, [path.join(dir, 'missing')]).status, 2);
});

const PROSE = path.join(SKILLS, 'ai-prose-cleanup', 'scripts', 'prose-scan.js');
const POSTCHECK = path.join(SKILLS, 'linkedin-content', 'scripts', 'post-check.js');
const METRICS = path.join(SKILLS, 'linkedin-content', 'scripts', 'post-metrics.js');
const withInput = (script, args, input) => spawnSync(process.execPath, [script, ...args], { encoding: 'utf8', input });

test('prose-scan reports tier-1 residue, placeholders, unsourced claims and invisible characters, and exits 1', () => {
  const text = 'Certainly! Here is the post.\n\nStudies show we leverage robust tools—daily.​ We hit {{your number}} clients. It’s not just a tool, it’s a movement.\n';
  const r = withInput(PROSE, ['-', '--json'], text);
  assert.strictEqual(r.status, 1, r.stderr);
  const out = JSON.parse(r.stdout);
  const kinds = (t) => out.findings.filter((f) => f.tier === t).map((f) => f.kind).sort();
  assert.deepStrictEqual(kinds(1), ['assistant framing', 'invisible character', 'placeholder', 'unsourced attribution']);
  assert.deepStrictEqual(kinds(2), ['false contrast', 'stock vocabulary', 'stock vocabulary']);
  assert.ok(kinds(3).includes('em dash'));
  assert.strictEqual(out.findings.find((f) => f.kind === 'invisible character').span, 'U+200B');
});

test('prose-scan passes plain specific prose and strips only invisible characters', () => {
  const plain = 'I shipped the fix on Tuesday. Two customers noticed within an hour, and one wrote back.';
  assert.strictEqual(withInput(PROSE, ['-'], plain).status, 0);
  const stripped = withInput(PROSE, ['-', '--strip-invisible'], 'a​b c — d').stdout;
  assert.strictEqual(stripped, 'ab c — d');
  assert.strictEqual(withInput(PROSE, ['--bogus', '-'], '').status, 2);
  assert.strictEqual(withInput(PROSE, [path.join(tmp(), 'missing.txt')], '').status, 2);
});

test('prose-scan flags uniform sentence length only with enough sentences', () => {
  const even = Array.from({ length: 8 }, (_, i) => `This sentence number ${i} has exactly eight words.`).join(' ');
  const r = JSON.parse(withInput(PROSE, ['-', '--json'], even).stdout);
  assert.ok(r.findings.some((f) => f.kind === 'uniform sentence length'));
  const short = JSON.parse(withInput(PROSE, ['-', '--json'], 'One two three four. Five six seven eight.').stdout);
  assert.ok(!short.findings.some((f) => f.kind === 'uniform sentence length'));
});

test('post-check fails on placeholders and over-limit text, and warns on hook, hashtags and bait', () => {
  const long = `${'A hook line that runs on and on '.repeat(6)}\n\nWe hit {{your number}} clients.\n\n#a #b #c #d\n\nThoughts?\n`;
  const r = withInput(POSTCHECK, ['-', '--json'], long);
  assert.strictEqual(r.status, 1, r.stderr);
  const rules = JSON.parse(r.stdout).issues.map((i) => `${i.level}:${i.rule}`);
  for (const want of ['error:placeholder', 'warn:hook', 'warn:hashtags', 'warn:engagement-bait']) assert.ok(rules.includes(want), `${want} in ${rules}`);
  const over = withInput(POSTCHECK, ['-', '--json'], 'x'.repeat(3001));
  assert.ok(JSON.parse(over.stdout).issues.some((i) => i.level === 'error' && i.rule === 'length'));
  assert.strictEqual(withInput(POSTCHECK, ['-', '--kind', 'comment'], 'y'.repeat(1251)).status, 1);
});

test('post-check reads banned words from the voice profile and accepts a clean post', () => {
  const dir = tmp();
  const voice = path.join(dir, 'voice.md');
  fs.writeFileSync(voice, '## How I sound\n- **Words I would never use:** synergy, thought leader\n');
  const r = JSON.parse(withInput(POSTCHECK, ['-', '--json', '--voice', voice], 'Real synergy here.\n').stdout);
  assert.ok(r.issues.some((i) => i.rule === 'voice' && /synergy/.test(i.detail)));
  const clean = 'Writing a proposal used to take me 5 hours. It now takes 20 minutes.\n\n' + 'We moved the pricing table out of the document and into its own page. '.repeat(10) + '\n\nWhat part of your proposals takes longest?\n';
  const ok = withInput(POSTCHECK, ['-', '--voice', voice], clean);
  assert.strictEqual(ok.status, 0, ok.stdout);
  assert.strictEqual(withInput(POSTCHECK, ['-', '--kind', 'tweet'], 'x').status, 2);
  assert.strictEqual(withInput(POSTCHECK, ['-', '--voice', path.join(dir, 'none.md')], 'x').status, 2);
});

test('post-metrics computes rates, ranks by engagement rate and refuses to call patterns on few posts', () => {
  const dir = tmp();
  const csv = path.join(dir, 'posts.csv');
  fs.writeFileSync(csv, '﻿Post title,Impressions,Reactions,Comments,Reposts,Hook\r\n"Fired my best client, and it paid","2,210",90,40,3,mistake\r\nTools list,11400,40,2,1,list\r\nWe lost $18k,1940,100,50,8,mistake\r\nNo reach,0,0,0,0,list\r\n');
  const r = spawnSync(process.execPath, [METRICS, csv, '--json', '--followers', '3000', '--group', 'Hook'], { encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.strictEqual(out.posts, 3);
  assert.strictEqual(out.skipped.length, 1);
  assert.deepStrictEqual(out.top.map((p) => p.post), ['We lost $18k', 'Fired my best client, and it paid', 'Tools list']);
  assert.ok(Math.abs(out.top[0].engagementRate - 158 / 1940) < 1e-9);
  assert.ok(Math.abs(out.top[1].reachMultiple - 2210 / 3000) < 1e-9);
  assert.strictEqual(out.enoughForPatterns, false);
  assert.deepStrictEqual(out.groups[0].values.map((v) => [v.value, v.n]), [['mistake', 2], ['list', 1]]);
});

test('post-metrics exits 2 on missing columns, unknown group columns and bad options', () => {
  const dir = tmp();
  const csv = path.join(dir, 'p.csv');
  fs.writeFileSync(csv, 'Title,Views\nA,10\n');
  const run = (...a) => spawnSync(process.execPath, [METRICS, ...a], { encoding: 'utf8' });
  const missing = run(csv);
  assert.strictEqual(missing.status, 2);
  assert.match(missing.stderr, /missing column\(s\): reactions, comments/);
  fs.writeFileSync(csv, 'Impressions,Reactions,Comments\n10,1,1\n');
  assert.strictEqual(run(csv, '--group', 'theme').status, 2);
  assert.strictEqual(run(csv, '--followers', '0').status, 2);
  assert.strictEqual(run().status, 2);
});

const CS = path.join(SKILLS, 'code-scanning', 'scripts');

function sarifRun(name, results) {
  return { version: '2.1.0', runs: [{ tool: { driver: { name } }, results }] };
}
const hit = (ruleId, file, line, extra = {}) => ({ ruleId, level: 'error', message: { text: ruleId }, locations: [{ physicalLocation: { artifactLocation: { uri: file }, region: { startLine: line, ...extra } } }], ...extra.result });

function scanFixture(root, files, scope = {}) {
  const out = tmp();
  fs.writeFileSync(path.join(out, 'run.json'), JSON.stringify({ scope: { root, mode: 'full', files: null, ...scope }, tools: [] }));
  for (const [name, report] of Object.entries(files)) fs.writeFileSync(path.join(out, `${name}.sarif`), JSON.stringify(report));
  return out;
}

test('normalise merges one issue found by two tools but keeps two rules from one tool apart', () => {
  const root = tmp();
  fs.writeFileSync(path.join(root, 'a.js'), 'const k = 1;\nconst t = 2;\nconst t = 2;\n');
  const out = scanFixture(root, {
    gitleaks: sarifRun('gitleaks', [hit('generic-api-key', 'a.js', 1, { snippet: { text: 'REDACTED' } })]),
    'scan-secrets': sarifRun('scan-secrets', [hit('Hard-coded secret assignment', 'a.js', 1)]),
    zizmor: sarifRun('zizmor', [hit('zizmor/artipacked', 'a.js', 2), hit('zizmor/unpinned-uses', 'a.js', 2), hit('zizmor/unpinned-uses', 'a.js', 2), hit('zizmor/unpinned-uses', 'a.js', 3)]),
  });
  const { normalise } = require(path.join(CS, 'normalise.js'));
  const s = normalise(out);
  assert.strictEqual(s.findings.length, 4, 'an identical line elsewhere is its own finding');
  assert.deepStrictEqual(s.findings.find((f) => f.category === 'secrets').tools, ['gitleaks', 'scan-secrets']);
  assert.strictEqual(s.dropped.duplicates, 2);
  assert.strictEqual(new Set(s.findings.map((f) => f.id)).size, s.findings.length, 'ids are unique');
  const combined = fs.readFileSync(path.join(out, 'results.sarif'), 'utf8');
  assert.doesNotMatch(combined, /REDACTED/, 'secret snippets never reach the combined SARIF');
  assert.match(combined, /keteLoom\/v1/);
});

test('normalise keeps each scanner\'s CWE and joins them when two tools agree', () => {
  const root = tmp();
  fs.writeFileSync(path.join(root, 'a.py'), 'one\ntwo\nthree\nfour\n');
  const { normalise } = require(path.join(CS, 'normalise.js'));
  const { banditToSarif } = require(path.join(CS, 'run-scanners.js'));
  const withRules = (name, results, rules) => { const r = sarifRun(name, results); r.runs[0].tool.driver.rules = rules; return r; };
  // Shapes copied from Opengrep 1.32, gosec 2.30 and Bandit 1.9.4 output.
  const opengrep = withRules('opengrep', [hit('shell', 'a.py', 1), hit('plain', 'a.py', 2)], [
    { id: 'shell', properties: { tags: ["CWE-078: Improper Neutralization of Special Elements used in an OS Command ('OS Command Injection')", 'OWASP-A03:2021 - Injection', 'security'] } },
    { id: 'plain', properties: { tags: ['OWASP-A03:2021 - Injection'] }, fullDescription: { text: 'like CWE-79' } },
  ]);
  const gosec = withRules('gosec', [hit('G401', 'a.py', 3)], [{ id: 'G401', relationships: [{ kinds: ['superset'], target: { id: '328', toolComponent: { name: 'CWE' } } }, { target: { id: '9', toolComponent: { name: 'Other' } } }] }]);
  const bandit = banditToSarif(JSON.stringify({ errors: [], results: [
    { test_id: 'B602', test_name: 'x', issue_severity: 'HIGH', issue_text: 'shell', filename: './a.py', line_number: 1, issue_cwe: { id: 88, link: 'https://cwe.mitre.org/data/definitions/88.html' } },
    { test_id: 'B000', test_name: 'y', issue_severity: 'LOW', issue_text: 'none', filename: './a.py', line_number: 4 },
  ] }), root, '1.9.4');
  const cwe = Object.fromEntries(normalise(scanFixture(root, { opengrep, gosec, bandit })).findings.map((f) => [f.line, [...f.cwe].sort()]));
  assert.deepStrictEqual(cwe, { 1: ['CWE-78', 'CWE-88'], 2: [], 3: ['CWE-328'], 4: [] });
});

test('normalise drops vendored, generated and out-of-diff paths, and the fingerprint survives a line shift', () => {
  const root = tmp();
  fs.writeFileSync(path.join(root, 'a.js'), 'eval(x);\n');
  const report = sarifRun('opengrep', [hit('eval', 'a.js', 1), hit('eval', 'node_modules/x/i.js', 3), hit('eval', 'public/app.min.js', 1), hit('eval', 'b.js', 1)]);
  const { normalise } = require(path.join(CS, 'normalise.js'));
  const first = normalise(scanFixture(root, { opengrep: report }, { mode: 'diff', files: ['a.js', 'node_modules/x/i.js'] }));
  assert.deepStrictEqual(first.findings.map((f) => f.file), ['a.js']);
  assert.deepStrictEqual(first.dropped, { excluded: 2, outsideDiff: 1, duplicates: 0 });
  fs.writeFileSync(path.join(root, 'a.js'), '// new header\n\neval(x);\n');
  const shifted = normalise(scanFixture(root, { opengrep: sarifRun('opengrep', [hit('eval', 'a.js', 3)]) }));
  assert.strictEqual(shifted.findings[0].fingerprint, first.findings[0].fingerprint);
});

test('normalise strips the local rules path from rule ids and makes file URIs repo-relative', () => {
  const root = tmp();
  fs.writeFileSync(path.join(root, 'a.js'), 'eval(x);\n');
  const rules = path.join(root, '.cache', 'rules', 'javascript');
  const id = `${path.dirname(rules).replace(/^[A-Za-z]:/, '').split(path.sep).join('.').replace(/^\./, '')}.javascript.eval`;
  const report = sarifRun('opengrep', [hit(id, path.join(root, 'a.js'), 1)]);
  report.runs[0].tool.driver.rules = [{ id, name: id, properties: { 'security-severity': '7.5' } }];
  const out = scanFixture(root, { opengrep: report });
  const run = JSON.parse(fs.readFileSync(path.join(out, 'run.json'), 'utf8'));
  fs.writeFileSync(path.join(out, 'run.json'), JSON.stringify({ ...run, rules }));
  const { normalise } = require(path.join(CS, 'normalise.js'));
  const f = normalise(out).findings[0];
  assert.deepStrictEqual([f.rule, f.severity, f.file], ['javascript.eval', 'high', 'a.js']);
  assert.ok(!fs.readFileSync(path.join(out, 'results.sarif'), 'utf8').includes(root), 'no local paths in the combined SARIF');
});

test('normalise keeps unrelated IaC issues on one line apart and pulls the finding out of Trivy messages', () => {
  const root = tmp();
  const trivy = hit('DS-0001', 'Dockerfile', 1);
  trivy.message.text = "Artifact: Dockerfile\nType: dockerfile\nMessage: Specify a tag in the 'FROM' statement\nLink: x";
  const { normalise } = require(path.join(CS, 'normalise.js'));
  const s = normalise(scanFixture(root, { checkov: sarifRun('checkov', [hit('CKV_DOCKER_3', 'Dockerfile', 1)]), trivy: sarifRun('trivy', [trivy]) }));
  assert.strictEqual(s.findings.length, 2);
  assert.ok(s.findings.some((f) => f.message === "Specify a tag in the 'FROM' statement"));
});

test('normalise ranks by security-severity, gates with --fail-on and rejects bad input', () => {
  const root = tmp();
  const out = scanFixture(root, { checkov: sarifRun('checkov', [{ ...hit('CKV_1', 'main.tf', 1), level: 'note', properties: { 'security-severity': '9.1' } }]) });
  const run = (...a) => spawnSync(process.execPath, [path.join(CS, 'normalise.js'), ...a], { encoding: 'utf8' });
  const ok = run(out);
  assert.strictEqual(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /\[critical\] main\.tf:1/);
  assert.strictEqual(run(out, '--fail-on', 'high').status, 1);
  assert.strictEqual(run(out, '--fail-on', 'urgent').status, 2);
  assert.strictEqual(run(tmp()).status, 2, 'no run.json');
});

test('check-tools detects which scanner categories apply and gives install commands for every OS', () => {
  const root = tmp();
  fs.mkdirSync(path.join(root, '.github', 'workflows'), { recursive: true });
  fs.writeFileSync(path.join(root, '.github', 'workflows', 'ci.yml'), 'on: push\n');
  fs.writeFileSync(path.join(root, 'app.py'), 'print(1)\n');
  fs.writeFileSync(path.join(root, 'Dockerfile'), 'FROM node:22\n');
  // An empty PATH and a temp home: the developer's real scanners must not run or write to their home.
  const home = tmp();
  const env = { ...process.env, PATH: tmp(), HOME: home, USERPROFILE: home };
  const r = spawnSync(process.execPath, [path.join(CS, 'check-tools.js'), root, '--json'], { encoding: 'utf8', env });
  assert.strictEqual(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.deepStrictEqual(out.tools.filter((t) => t.installed).map((t) => t.name), [], 'nothing found on an empty PATH');
  assert.deepStrictEqual(fs.readdirSync(home), [], 'nothing written to the home folder');
  const applies = Object.fromEntries(out.tools.map((t) => [t.name, t.applies]));
  assert.deepStrictEqual([applies.bandit, applies.hadolint, applies.zizmor, applies.gosec, applies.checkov], [true, true, true, false, false]);
  for (const t of out.tools) assert.deepStrictEqual(Object.keys(t.install).sort(), ['linux', 'macos', 'windows']);
  assert.strictEqual(spawnSync(process.execPath, [path.join(CS, 'check-tools.js'), '--nope'], { encoding: 'utf8' }).status, 2);
});

// Fake scanners are shell scripts, which Windows can't spawn without a shell.
test('run-scanners keeps going when one tool fails or times out, and fails a SAST run with no rules', { skip: process.platform === 'win32' }, () => {
  const repo = tmp();
  execFileSync('git', ['init', '-q'], { cwd: repo });
  fs.writeFileSync(path.join(repo, 'a.js'), 'x\n');
  const bin = tmp();
  const fake = (name, body) => {
    fs.writeFileSync(path.join(bin, name), `#!/bin/sh\nif [ "$1" = version ] || [ "$1" = --version ]; then echo "${name} 1.2.3"; exit 0; fi\n${body}\n`);
    fs.chmodSync(path.join(bin, name), 0o755);
  };
  fake('gitleaks', `while [ $# -gt 0 ]; do [ "$1" = --report-path ] && out="$2"; shift; done\necho '${JSON.stringify(sarifRun('gitleaks', [hit('k', 'a.js', 1)]))}' > "$out"`);
  fake('zizmor', 'echo "not sarif"; exit 3');
  fake('opengrep', 'exec sleep 5');
  // A rejected rule config: exit 0, valid SARIF, no rules.
  fake('semgrep', `while [ $# -gt 0 ]; do [ "$1" = --output ] && out="$2"; shift; done\necho '${JSON.stringify(sarifRun('semgrep', []))}' > "$out"`);
  const out = path.join(tmp(), 'scan');
  const r = spawnSync(process.execPath, [path.join(CS, 'run-scanners.js'), repo, '--out', out, '--tools', 'zizmor,opengrep,semgrep,gitleaks', '--rules', bin, '--timeout', '1'], {
    encoding: 'utf8', env: { ...process.env, PATH: `${bin}${path.delimiter}${process.env.PATH}` },
  });
  assert.strictEqual(r.status, 0, r.stderr);
  const status = Object.fromEntries(JSON.parse(fs.readFileSync(path.join(out, 'run.json'), 'utf8')).tools.map((t) => [t.name, t.status]));
  assert.deepStrictEqual(status, { zizmor: 'failed', opengrep: 'timeout', semgrep: 'failed', gitleaks: 'ok' });
  assert.ok(fs.existsSync(path.join(out, 'gitleaks.sarif')));
});

test('run-scanners rejects option-like refs and unknown arguments', () => {
  const run = (...a) => spawnSync(process.execPath, [path.join(CS, 'run-scanners.js'), ...a], { encoding: 'utf8' });
  assert.strictEqual(run('.', '--diff', '--output=/etc/x').status, 2);
  assert.strictEqual(run('.', '--frobnicate').status, 2);
  assert.strictEqual(run('.', '--timeout', '0').status, 2);
});

test('bandit JSON becomes SARIF with hard-coded values masked and parse errors kept', () => {
  const { banditToSarif } = require(path.join(CS, 'run-scanners.js'));
  const value = `AKIA${'Q'.repeat(16)}`;
  const report = banditToSarif(JSON.stringify({
    results: [{ filename: './app/settings.py', line_number: 3, test_id: 'B105', test_name: 'hardcoded_password_string', issue_severity: 'LOW', issue_text: `Possible hardcoded password: '${value}'` }],
    errors: [{ filename: './bad.py', reason: 'syntax error' }],
  }), '/repo', '1.9.4');
  const r = report.runs[0].results[0];
  assert.strictEqual(r.message.text, "Possible hardcoded password: 'AKIA… (20 chars)'");
  assert.deepStrictEqual([r.ruleId, r.level, r.locations[0].physicalLocation.artifactLocation.uri], ['B105:hardcoded_password_string', 'note', 'app/settings.py']);
  assert.strictEqual(report.runs[0].invocations[0].toolExecutionNotifications[0].level, 'error');
});
