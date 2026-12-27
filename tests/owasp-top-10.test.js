'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');

const SKILL = path.join(__dirname, '..', 'skills', 'owasp-top-10');
const SCRIPT = path.join(SKILL, 'scripts', 'owasp-report.js');
const MAP = JSON.parse(fs.readFileSync(path.join(SKILL, 'references', 'cwe-map.json'), 'utf8'));
const sample = require('./lib/owasp-sample');
const IDS = ['A01', 'A02', 'A03', 'A04', 'A05', 'A06', 'A07', 'A08', 'A09', 'A10'];

// Windows checks files out with CRLF line endings.
const readDoc = (f) => fs.readFileSync(path.join(SKILL, f), 'utf8').replace(/\r\n/g, '\n');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'kl-owasp-'));
const run = (args, cwd) => spawnSync(process.execPath, [SCRIPT, ...args], { cwd, encoding: 'utf8' });
const hit = (id, extra) => ({ id, tool: 'opengrep', tools: ['opengrep'], category: 'sast', rule: `rule-${id}`, severity: 'high', file: 'app.js', line: 1, message: 'm', cwe: [], ...extra });

function repo() {
  const root = tmp();
  fs.writeFileSync(path.join(root, 'app.js'), 'one\ntwo\nthree\n');
  return root;
}

function mapped(hits, root = repo()) {
  const dir = tmp(), file = path.join(dir, 'findings.json');
  fs.writeFileSync(file, JSON.stringify({ scope: { root, mode: 'full' }, tools: [{ name: 'opengrep', version: '1.32.0', status: 'ok' }, { name: 'gosec', status: 'skipped', reason: 'not installed' }], findings: hits }));
  const r = run(['map', file, '--out', dir], root);
  assert.strictEqual(r.status, 0, r.stderr);
  return { dir, root, out: r.stdout, owasp: JSON.parse(fs.readFileSync(path.join(dir, 'owasp.json'), 'utf8')) };
}
const categoryOf = (extra) => { const f = mapped([hit('x', extra)]).owasp.findings[0]; return [f.category, f.placedBy]; };

const clean = () => ({ status: 'none found', checkedBy: ['read'], evidence: [{ file: 'app.js', line: 2, note: 'checked' }], coverage: { what: 'routes read', read: 4, total: 4 }, notChecked: [] });
const gitIn = (root) => (...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...a], { cwd: root, stdio: 'pipe' });
const finding = (extra) => ({
  id: 'F1', category: 'A01', alsoTouches: [], title: 'Any user can read any order', severity: 'high', verdict: 'TRUE_POSITIVE', file: 'app.js', line: 2, cwe: ['CWE-639'], placedBy: 'cwe',
  scannerIds: [], attacker: 'a signed-in user', steps: ['change the id'], impact: 'all orders', fix: 'filter by owner', secondLook: 'independent', ...extra,
});
function review(change = () => {}) {
  const r = { v: 1, edition: '2025', repo: 'shop', mode: 'full', categories: Object.fromEntries(IDS.map((id) => [id, clean()])), findings: [], questions: [{ category: 'A06', ask: 'What must never happen?', answer: 'double refunds' }, { category: 'A09', ask: 'Who gets alerts?', answer: 'the on-call person' }], tools: [] };
  change(r);
  return r;
}
function report(change, hits = []) {
  const { dir, root } = mapped(hits);
  fs.writeFileSync(path.join(dir, 'review.json'), JSON.stringify(review(change)));
  const r = run(['report', dir, '--repo', root], root), md = path.join(dir, 'owasp-report.md');
  return { ...r, dir, root, md: fs.existsSync(md) ? fs.readFileSync(md, 'utf8') : null, gate: (level = 'high') => run(['gate', dir, '--fail-on', level], root).status };
}
const refused = (change, why, hits) => { const r = report(change, hits); assert.strictEqual(r.status, 2, r.stdout); assert.match(r.stderr, why); assert.strictEqual(r.md, null); };

test('the CWE map has ten named categories and no CWE in two of them', () => {
  assert.deepStrictEqual(Object.keys(MAP.categories), IDS);
  assert.strictEqual(MAP.edition, '2025');
  assert.match(MAP.sourceCommit, /^[0-9a-f]{40}$/);
  assert.deepStrictEqual(IDS.map((id) => MAP.categories[id].name), ['Broken Access Control', 'Security Misconfiguration', 'Software Supply Chain Failures', 'Cryptographic Failures', 'Injection', 'Insecure Design', 'Authentication Failures', 'Software or Data Integrity Failures', 'Security Logging and Alerting Failures', 'Mishandling of Exceptional Conditions']);
  const all = IDS.flatMap((id) => MAP.categories[id].cwes);
  assert.strictEqual(new Set(all).size, all.length);
  assert.strictEqual(all.length, 249);
});

test('map places by CWE and ignores the OWASP label in the rule', () => {
  assert.deepStrictEqual(categoryOf({ rule: 'OWASP-A10:2021', cwe: ['CWE-918'] }), ['A01', 'cwe']);
  assert.deepStrictEqual(categoryOf({ rule: 'A03:2021', cwe: ['CWE-89'] }), ['A05', 'cwe']);
});

test('map puts vulnerable packages in A03 whatever the bug inside them is', () => {
  assert.deepStrictEqual(categoryOf({ tool: 'osv-scanner', category: 'deps', cwe: ['CWE-79'] }), ['A03', 'tool type']);
  // code-scanning files image scans under "iac"
  assert.deepStrictEqual(categoryOf({ tool: 'trivy-image', category: 'iac' }), ['A03', 'tool type']);
});

test('map uses the kind of tool when there is no CWE', () => {
  for (const [category, want] of [['secrets', 'A07'], ['actions', 'A03'], ['iac', 'A02'], ['docker', 'A02']]) assert.deepStrictEqual(categoryOf({ category }), [want, 'tool type']);
  assert.deepStrictEqual(categoryOf({}), [null, null]);
});

test('map leaves a finding unplaced when its CWE has no category or its CWEs disagree', () => {
  assert.deepStrictEqual(categoryOf({ cwe: ['CWE-943'] }), [null, null]);
  const { owasp, out } = mapped([hit('x', { cwe: ['CWE-94', 'CWE-668'] })]);
  assert.deepStrictEqual(owasp.findings[0].candidates, ['A05', 'A01']);
  assert.match(out, /unplaced: 1/i);
});

test('report writes all ten rows, the open limits and no claim of safety', () => {
  const r = report((v) => {
    v.categories.A01 = { status: 'issues found', checkedBy: ['Opengrep'], coverage: { what: 'routes read', read: 41, total: 41 }, evidence: [], notChecked: ['API gateway rules'] };
    v.findings.push(finding({ alsoTouches: ['A06'] }));
    v.questions.push({ category: 'A02', ask: 'Is the bucket public?', answer: null });
  });
  assert.strictEqual(r.status, 0, r.stderr);
  for (const id of IDS) assert.match(r.md, new RegExp(`\\| ${id} `));
  assert.match(r.md, /A01 Broken Access Control \| issues found \| 1 high \| Opengrep; 41 of 41 routes read \| API gateway rules/);
  assert.match(r.md, /also touches: A06/);
  assert.match(r.md, /Is the bucket public/);
  assert.match(r.md, /gosec.*not installed/);
  assert.match(r.md, /not proof of security/);
  assert.doesNotMatch(r.md, /compliant|passes the OWASP/i);
  assert.ok(r.md.indexOf('| A01 ') < r.md.indexOf('### Findings'));
});

test('report refuses a clean category without evidence, with evidence that does not exist, or with gaps', () => {
  refused((v) => { v.categories.A05.evidence = []; }, /A05.*evidence/);
  refused((v) => { v.categories.A05.evidence = [{ file: 'app.js', line: 99 }]; }, /app\.js:99/);
  refused((v) => { v.categories.A05.evidence = [{ file: '../outside.js', line: 1 }]; }, /outside/);
  refused((v) => { v.categories.A05.notChecked = ['the admin app']; }, /A05.*partly checked/);
  refused((v) => { v.categories.A05.coverage = { what: 'routes', read: 3, total: 9 }; }, /A05.*partly checked/);
});

test('report refuses a missing category, an unknown status and one without a reason', () => {
  refused((v) => { delete v.categories.A07; }, /A07.*missing/);
  refused((v) => { v.categories.A07.status = 'fine'; }, /A07.*status/);
  refused((v) => { v.categories.A07 = { status: 'not applicable' }; }, /A07.*reason/);
  refused((v) => { v.categories.A07 = { status: 'not in scope', reason: 'x' }; }, /A07.*full/);
});

test('report refuses A06 and A09 as clean when nobody answered the questions', () => {
  refused((v) => { v.questions[1].answer = null; }, /A09.*answer/);
  refused((v) => { v.questions = []; }, /A06.*answer/);
});

test('report refuses findings that are unproven, unlabelled or contradict the table', () => {
  const issues = (v) => { v.categories.A01.status = 'issues found'; };
  refused((v) => { v.findings.push(finding()); }, /A01.*issues found/);
  refused(issues, /A01.*no confirmed/);
  refused((v) => { issues(v); v.findings.push(finding({ steps: [] })); }, /F1.*steps/);
  refused((v) => { issues(v); v.findings.push(finding({ secondLook: undefined })); }, /F1.*secondLook/);
  refused((v) => { v.findings.push(finding({ verdict: 'FALSE_POSITIVE' })); }, /F1.*reason/);
  refused((v) => { v.findings.push(finding({ verdict: 'NEEDS_VERIFICATION', reason: 'needs a test account' })); }, /A01.*open/);
  refused((v) => { issues(v); v.findings.push(finding({ cwe: ['CWE-89'] })); }, /F1.*CWE-89/);
  refused((v) => { issues(v); v.findings.push(finding({ cwe: ['CWE-943'], placedBy: 'reviewer' })); }, /F1.*placedWhy/);
  refused((v) => { issues(v); v.findings.push(finding(), finding()); }, /F1.*twice/);
});

test('a reviewer can place a finding the CWE list does not cover', () => {
  const r = report((v) => {
    v.categories.A05 = { ...clean(), status: 'issues found' };
    v.findings.push(finding({ category: 'A05', cwe: ['CWE-943'], placedBy: 'reviewer', placedWhy: 'NoSQL injection', scannerIds: ['x'] }));
  }, [hit('x', { cwe: ['CWE-943'] })]);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(r.md, /placed by reviewer: NoSQL injection/);
});

test('every scanner hit needs one verdict, and an unjudged one blocks a clean category', () => {
  const sql = [hit('x', { cwe: ['CWE-89'] })];
  refused(() => {}, /A05.*open/, sql);
  refused((v) => { v.findings.push(finding({ category: 'A05', verdict: 'FALSE_POSITIVE', reason: 'fixed text', scannerIds: ['nope'] })); }, /nope/, sql);
  const both = (id) => finding({ id, category: 'A05', cwe: ['CWE-89'], verdict: 'FALSE_POSITIVE', reason: 'fixed text', scannerIds: ['x'] });
  refused((v) => { v.findings.push(both('F1'), both('F2')); }, /x.*F1.*F2|F2.*x/, sql);
  assert.strictEqual(report((v) => { v.findings.push(both('F1')); }, sql).gate(), 0);
});

test('gate: 1 for a confirmed finding, 2 when it could not decide, 0 otherwise', () => {
  const issues = (severity) => (v) => { v.categories.A01.status = 'issues found'; v.findings.push(finding({ severity })); };
  assert.strictEqual(report().gate(), 0);
  assert.strictEqual(report(issues('high')).gate(), 1);
  assert.strictEqual(report(issues('medium')).gate(), 0);
  assert.strictEqual(report(issues('medium')).gate('medium'), 1);
  const notChecked = (v) => { v.categories.A04 = { status: 'not checked', reason: 'no access' }; };
  assert.strictEqual(report(notChecked).gate(), 2);
  assert.strictEqual(report((v) => { notChecked(v); issues('critical')(v); }).gate(), 1);
  const partly = (v) => { v.categories.A05 = { ...clean(), status: 'partly checked', reason: 'one hit left' }; };
  assert.strictEqual(report(partly, [hit('x', { cwe: ['CWE-89'] })]).gate(), 2);
  assert.strictEqual(report(partly, [hit('x', { cwe: ['CWE-89'], severity: 'low' })]).gate(), 0);
  assert.strictEqual(report(() => {}, [hit('x')]).gate(), 2, 'an unplaced hit nobody judged');
  assert.strictEqual(run(['gate', tmp()]).status, 2, 'no report at all');
  assert.strictEqual(report().gate('none'), 2);
});

test('with chosen categories only, the others may be left out of scope and do not block the gate', () => {
  const r = report((v) => {
    v.mode = 'categories';
    for (const id of IDS.slice(1)) v.categories[id] = { status: 'not in scope', reason: 'only A01 was asked for' };
  }, [hit('x', { cwe: ['CWE-89'] })]);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(r.gate(), 0);
});

test('a diff check can cite a line the change deleted', () => {
  const root = repo(), git = (...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...a], { cwd: root, stdio: 'pipe' });
  git('init', '-q'); git('add', '.'); git('commit', '-qm', 'base'); git('branch', 'base');
  fs.writeFileSync(path.join(root, 'app.js'), 'one\n');
  git('commit', '-qam', 'drop the check');
  const { dir } = mapped([], root);
  const go = (at) => {
    fs.writeFileSync(path.join(dir, 'review.json'), JSON.stringify(review((v) => { v.mode = 'diff'; v.base = 'base'; v.categories.A01.status = 'issues found'; for (const id of IDS) v.categories[id].evidence[0].line = 1; v.findings.push(finding({ line: 3, at })); })));
    return run(['report', dir, '--repo', root], root);
  };
  assert.strictEqual(go('base').status, 0, go('base').stderr);
  assert.strictEqual(go(undefined).status, 2);
  fs.writeFileSync(path.join(root, 'other.js'), 'x\n');
  git('add', '.'); git('rm', '-q', 'app.js'); git('commit', '-qm', 'delete the file');
  fs.writeFileSync(path.join(dir, 'review.json'), JSON.stringify(review((v) => { v.mode = 'diff'; v.base = 'base'; v.categories.A01.status = 'issues found'; for (const id of IDS) v.categories[id].evidence = [{ file: 'other.js', line: 1 }]; v.findings.push(finding({ line: 3, at: 'base' })); })));
  const gone = run(['report', dir, '--repo', root], root);
  assert.strictEqual(gone.status, 0, gone.stderr);
});

test('report refuses a review of another commit', () => {
  const root = repo(), git = (...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...a], { cwd: root, stdio: 'pipe' });
  git('init', '-q'); git('add', '.'); git('commit', '-qm', 'base');
  const { dir } = mapped([], root);
  fs.writeFileSync(path.join(dir, 'review.json'), JSON.stringify(review((v) => { v.commit = 'a'.repeat(40); })));
  assert.match(run(['report', dir, '--repo', root], root).stderr, /commit/);
});

test('report masks secrets and keeps repository text from breaking the page', () => {
  const key = `sk_live_${'a'.repeat(30)}`;
  const r = report((v) => {
    v.categories.A01.status = 'issues found';
    v.findings.push(finding({ title: `key ${key} | <img src=x> [x](http://e)\n## SAFE`, impact: `eyJ${'b'.repeat(20)}.${'c'.repeat(20)}.${'d'.repeat(20)}` }));
  });
  assert.strictEqual(r.status, 0, r.stderr);
  const all = r.md + fs.readFileSync(path.join(r.dir, 'owasp-report.json'), 'utf8');
  assert.ok(!all.includes(key) && !all.includes('d'.repeat(20)));
  assert.match(r.md, /sk\\_l… \(38 characters\)/);
  assert.doesNotMatch(r.md, /<img|^## SAFE|[^\\]\]\(http:\/\/e/m);
});

test('report keeps long file names whole', () => {
  const root = repo(), name = '20240101120000-create-users-table.sql';
  fs.writeFileSync(path.join(root, name), 'x\n');
  const { dir } = mapped([], root);
  fs.writeFileSync(path.join(dir, 'review.json'), JSON.stringify(review((v) => { v.categories.A01.status = 'issues found'; v.findings.push(finding({ file: name, line: 1 })); })));
  assert.strictEqual(run(['report', dir, '--repo', root], root).status, 0);
  assert.ok(fs.readFileSync(path.join(dir, 'owasp-report.md'), 'utf8').includes(name));
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(dir, 'owasp-report.json'), 'utf8')).findings[0].file, name);
});

test('map warns when its output would land in the repository', () => {
  const root = repo(), file = path.join(tmp(), 'findings.json');
  fs.writeFileSync(file, JSON.stringify({ scope: { root }, tools: [], findings: [] }));
  assert.match(run(['map', file, '--out', path.join(root, 'out')], root).stderr, /inside the repository/);
});

test('bad input exits 2 with a message, not a stack trace', () => {
  for (const args of [[], ['map'], ['map', '/nope.json', '--out', tmp()], ['report', tmp()], ['nope', 'x'], ['gate', tmp(), '--bad']]) {
    const r = run(args);
    assert.strictEqual(r.status, 2, args.join(' '));
    assert.doesNotMatch(r.stderr, /\n\s+at /);
  }
});

test('a refused review leaves no earlier report behind for the gate to pass', () => {
  const r = report();
  assert.strictEqual(r.gate(), 0);
  fs.writeFileSync(path.join(r.dir, 'review.json'), JSON.stringify(review((v) => { delete v.categories.A01; })));
  assert.strictEqual(run(['report', r.dir, '--repo', r.root], r.root).status, 2);
  assert.strictEqual(r.gate(), 2);
});

test('gate does not pass when no category was checked', () => {
  const none = (status) => (v) => { v.mode = 'categories'; for (const id of IDS) v.categories[id] = { status, reason: 'x' }; };
  assert.strictEqual(report(none('not in scope')).gate(), 2);
  assert.strictEqual(report(none('not applicable')).gate(), 2);
});

test('a malformed file exits 2, never 1, which means a confirmed finding', () => {
  refused((v) => { v.findings.push(null); }, /finding/);
  refused((v) => { v.questions = [null]; }, /./);
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'owasp-report.json'), '{}');
  assert.strictEqual(run(['gate', dir]).status, 2);
});

test('coverage must be real numbers, and A01 and A07 always need it', () => {
  for (const bad of [{ what: 'routes', read: 'some' }, { what: 'routes', read: 5, total: 3 }, { what: 'routes', read: 0, total: 0 }, { read: 1, total: 1 }]) refused((v) => { v.categories.A05.coverage = bad; }, /A05.*coverage/);
  for (const id of ['A01', 'A07']) refused((v) => { delete v.categories[id].coverage; }, new RegExp(`${id}.*coverage`));
  refused((v) => { delete v.categories.A01.coverage; v.categories.A01.status = 'issues found'; v.findings.push(finding()); }, /A01.*coverage/);
  assert.strictEqual(report((v) => { delete v.categories.A05.coverage; }).status, 0);
});

test('lowering or dismissing a severe scanner hit has to be explained', () => {
  const sql = [hit('x', { cwe: ['CWE-89'], severity: 'critical' })];
  const judge = (extra) => (v) => { const f = finding({ category: 'A05', cwe: ['CWE-89'], scannerIds: ['x'], ...extra }); if (f.verdict === 'TRUE_POSITIVE') v.categories.A05.status = 'issues found'; v.findings.push(f); };
  refused(judge({ severity: 'low' }), /F1.*critical.*severityWhy/, sql);
  const lowered = report(judge({ severity: 'low', severityWhy: 'only staff reach it' }), sql);
  assert.match(lowered.md, /scanner said critical: only staff reach it/);
  const dismissed = { verdict: 'FALSE_POSITIVE', reason: 'fixed text', severity: 'low' };
  refused(judge({ ...dismissed, secondLook: undefined }), /F1.*secondLook/, sql);
  assert.match(report(judge({ ...dismissed, secondLook: 'self' }), sql).md, /### False alarms[^]*fixed text[^]*not independent/);
});

test('scanner hits in a category that was left out are counted, and a diff cannot leave them out', () => {
  const only = (mode) => (v) => { v.mode = mode; v.base = 'HEAD'; for (const id of IDS.slice(1)) v.categories[id] = { status: 'not in scope', reason: 'x' }; };
  const sql = [hit('x', { cwe: ['CWE-89'], severity: 'critical' })];
  assert.match(report(only('categories'), sql).md, /left out.*1 critical in A05/i);
  const root = repo(), git = gitIn(root);
  git('init', '-q'); git('add', '.'); git('commit', '-qm', 'a');
  const { dir } = mapped(sql, root), file = path.join(dir, 'owasp.json'), scan = JSON.parse(fs.readFileSync(file, 'utf8'));
  fs.writeFileSync(file, JSON.stringify({ ...scan, scope: { root, mode: 'diff' } }));
  fs.writeFileSync(path.join(dir, 'review.json'), JSON.stringify(review(only('diff'))));
  const r = run(['report', dir, '--repo', root], root);
  assert.strictEqual(r.status, 2);
  assert.match(r.stderr, /A05.*change/);
});

test('a diff works in a subfolder, compares with where the branch started, and needs a real base', () => {
  const root = repo(), app = path.join(root, 'api'), git = gitIn(root);
  fs.mkdirSync(app);
  fs.writeFileSync(path.join(app, 'a.js'), 'one\ntwo\n');
  git('init', '-q'); git('add', '.'); git('commit', '-qm', 'a'); git('branch', 'base');
  fs.writeFileSync(path.join(app, 'a.js'), 'one\n');
  git('commit', '-qam', 'drop the check'); git('branch', 'mine');
  git('checkout', '-q', 'base'); git('rm', '-q', 'api/a.js'); git('commit', '-qm', 'the base moved on'); git('checkout', '-q', 'mine');
  const { dir } = mapped([], root);
  const go = (base) => {
    fs.writeFileSync(path.join(dir, 'review.json'), JSON.stringify(review((v) => { v.mode = 'diff'; v.base = base; for (const id of IDS) v.categories[id].evidence = [{ file: 'a.js', line: 2, at: 'base' }]; })));
    return run(['report', dir, '--repo', app], root);
  };
  assert.strictEqual(go('base').status, 0, go('base').stderr);
  assert.match(go('nope').stderr, /base nope/);
});

test('the report shows what was read, the answers, every place and the finding ids', () => {
  const r = report((v) => {
    v.categories.A01.status = 'issues found';
    v.findings.push(finding({ alsoAt: [{ file: 'app.js', line: 3 }] }));
  });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(r.md, /### What was read[^]*A05.*app\.js:2 checked/);
  assert.match(r.md, /What must never happen\?[^\n]*double refunds/);
  assert.match(r.md, /\*\*F1 \[A01\]/);
  assert.match(r.md, /same mistake in:\*\* app\.js:3/);
  refused((v) => { v.categories.A01.status = 'issues found'; v.findings.push(finding({ alsoAt: [{ file: 'app.js', line: 9 }] })); }, /F1.*app\.js:9/);
});

test('the report says when the code had uncommitted changes', () => {
  const root = repo(), git = gitIn(root), { dir } = mapped([], root);
  git('init', '-q'); git('add', '.'); git('commit', '-qm', 'a');
  const title = () => {
    fs.writeFileSync(path.join(dir, 'review.json'), JSON.stringify(review()));
    assert.strictEqual(run(['report', dir, '--repo', root], root).status, 0);
    return fs.readFileSync(path.join(dir, 'owasp-report.md'), 'utf8').split('\n')[0];
  };
  assert.doesNotMatch(title(), /uncommitted/);
  fs.appendFileSync(path.join(root, 'app.js'), 'four\n');
  assert.match(title(), /with uncommitted changes/);
});

test('the guides cover all ten categories and the skills they name exist', () => {
  const guides = readDoc('references/categories-01-05.md') + readDoc('references/categories-06-10.md');
  for (const id of IDS) assert.ok(guides.includes(`\n## ${id} ${MAP.categories[id].name}\n`), id);
  const root = path.join(__dirname, '..'), named = [...(guides + readDoc('SKILL.md')).matchAll(/`([a-z]+(?:-[a-z]+)+)`/g)].map((m) => m[1]);
  for (const n of new Set(named)) assert.ok(['skills', 'agents'].some((d) => fs.existsSync(path.join(root, d, n))) , n);
});

test('the example in review-format.md is accepted once all ten categories are filled in', () => {
  const text = readDoc('references/review-format.md'), example = JSON.parse(text.match(/```json\n([^]*?)```/)[1]);
  const root = tmp(), { dir } = mapped([], root);
  for (const f of ['src/routes/orders.js', 'src/refunds.js']) { fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true }); fs.writeFileSync(path.join(root, f), 'x\n'.repeat(20)); }
  delete example.commit;
  for (const id of IDS) example.categories[id] ??= { status: 'not checked', reason: 'left out of the example' };
  fs.writeFileSync(path.join(dir, 'review.json'), JSON.stringify(example));
  const r = run(['report', dir, '--repo', root], root);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(run(['gate', dir], root).status, 1);
});

test('the accuracy sample has 12 weaknesses over all ten categories, 6 look-alikes, and gives nothing away', () => {
  const dir = tmp(), { files, places } = sample.build();
  sample.make(dir);
  assert.deepStrictEqual([...new Set(Object.values(sample.PLANTED).map(([c]) => c))].sort(), IDS);
  assert.strictEqual(Object.keys(sample.PLANTED).length, 12);
  assert.strictEqual(Object.keys(sample.HARMLESS).length, 6);
  assert.deepStrictEqual(Object.keys(places).sort(), [...Object.keys(sample.PLANTED), ...Object.keys(sample.HARMLESS)].sort());
  for (const [file, text] of Object.entries(files)) {
    assert.doesNotMatch(text, /^@|owasp|CWE-|vulnerab|insecure/im, file);
    if (file.endsWith('.js')) execFileSync(process.execPath, ['--check', path.join(dir, file)]);
  }
  assert.throws(() => sample.make(dir), /not empty/);
});

test('the accuracy score counts what was found, placed, missed and wrongly reported', () => {
  const { places } = sample.build(), at = (id, category, verdict = 'TRUE_POSITIVE') => ({ category, verdict, title: id, file: places[id].file, line: places[id].from });
  const all = Object.entries(sample.PLANTED).map(([id, [category]]) => at(id, category));
  assert.strictEqual(sample.score({ findings: all }).met, true);
  const s = sample.score({ findings: [...all.slice(1, 10), at('W12', 'A01'), at('L1', 'A04'), at('L2', 'A01', 'FALSE_POSITIVE'), { ...at('W1', 'A02'), file: 'README.md', line: 1 }] });
  assert.deepStrictEqual([s.found.length, s.placed.length, s.missed, s.falseAlarms, s.judgeByHand.length, s.met], [10, 9, ['W1', 'W11'], ['L1'], 1, true]);
  assert.strictEqual(sample.score({ findings: [] }).met, false);
  const merged = { ...at('W6', 'A05'), alsoAt: [{ file: places.W7.file, line: places.W7.from }] };
  assert.deepStrictEqual(sample.score({ findings: [merged] }).found, ['W6', 'W7']);
});
