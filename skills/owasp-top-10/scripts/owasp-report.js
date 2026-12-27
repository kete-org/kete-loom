#!/usr/bin/env node
'use strict';

// Does the parts of an OWASP Top 10 check that should not be done by hand: placing findings, checking that the
// review is complete, and deciding the gate.
//   node owasp-report.js map <findings.json> --out <dir>        findings.json comes from the code-scanning skill
//   node owasp-report.js report <dir> [--repo <folder>]         reads owasp.json and the review.json you wrote
//   node owasp-report.js gate <dir> [--fail-on critical|high|medium|low]
// The label inside a scanner's rule is ignored: most are for an older edition, where the same number can mean
// another risk. Findings are placed by CWE. Reads the repository; writes only in the folder you name.
// Exit codes: 0 done or pass, 1 the gate failed, 2 bad input, an incomplete review, or could not decide.

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const MAP = require('../references/cwe-map.json');

const USAGE = 'usage: owasp-report.js map <findings.json> --out <dir> | report <dir> [--repo <folder>] | gate <dir> [--fail-on critical|high|medium|low]';
const IDS = Object.keys(MAP.categories);
const SEVERITIES = ['critical', 'high', 'medium', 'low'];
const STATUSES = ['issues found', 'none found', 'partly checked', 'not checked', 'not applicable', 'not in scope'];
const VERDICTS = ['TRUE_POSITIVE', 'FALSE_POSITIVE', 'NEEDS_VERIFICATION'];
const LOOKED = { independent: 'by a separate reviewer', self: 'by the same reviewer, so not independent', none: 'none' };
const SECOND_LOOK = Object.keys(LOOKED);
// What a finding is about when its tool gives no CWE. The keys are code-scanning's categories.
const BY_TOOL = { secrets: 'A07', actions: 'A03', iac: 'A02', docker: 'A02' };
const HOME = new Map(IDS.flatMap((id) => MAP.categories[id].cwes.map((n) => [`CWE-${n}`, id])));

class InputError extends Error {}

const homes = (cwe) => [...new Set((cwe || []).map((c) => HOME.get(c)).filter(Boolean))];
const list = (v) => (Array.isArray(v) ? v : []);
const said = (v) => typeof v === 'string' && v.trim() !== '';
const worse = (a, b) => SEVERITIES.includes(a) && SEVERITIES.indexOf(a) < SEVERITIES.indexOf(b);
const short = (c) => Boolean(c.coverage && c.coverage.read < c.coverage.total);
// Hits in a category that was left out: nobody judged them, so the report has to count them.
const tally = (hits) => IDS.flatMap((id) => SEVERITIES.map((s) => [hits.filter((h) => h.category === id && h.severity === s).length, s, id])).filter(([n]) => n).map(([n, s, id]) => `${n} ${s} in ${id}`).join(', ');

function place(f) {
  // A vulnerable package is a supply chain problem, whatever the bug inside it. Image scans are filed under "iac".
  if (f.category === 'deps' || f.tool === 'trivy-image') return { category: 'A03', placedBy: 'tool type' };
  const found = homes(f.cwe);
  if (found.length === 1) return { category: found[0], placedBy: 'cwe' };
  if (found.length > 1) return { category: null, placedBy: null, candidates: found };
  const usual = !list(f.cwe).length && BY_TOOL[f.category];
  return usual ? { category: usual, placedBy: 'tool type' } : { category: null, placedBy: null };
}

function readJson(file) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) { throw new InputError(`cannot read ${file}: ${e.code || e.message}`); }
  try { return JSON.parse(text); } catch { throw new InputError(`${file} is not valid JSON`); }
}

const within = (root, file) => { const r = path.relative(root, file); return r !== '' && r !== '..' && !r.startsWith(`..${path.sep}`) && !path.isAbsolute(r); };
const real = (p) => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };

function map(file, out) {
  const scan = readJson(file);
  if (!Array.isArray(scan.findings)) throw new InputError(`${file} has no findings list. Use the findings.json written by code-scanning's normalise.js`);
  const findings = scan.findings.map(({ id, tool, tools, rule, severity, file: at, line, message, cwe }, i) => ({ id, tool, tools, rule, severity, file: at, line, message, cwe: list(cwe), ...place(scan.findings[i]) }));
  fs.mkdirSync(out, { recursive: true });
  const root = scan.scope && scan.scope.root;
  if (root && within(real(root), real(out))) console.error(`Warning: ${out} is inside the repository. These files describe how to attack the app; keep them out of git.`);
  fs.writeFileSync(path.join(out, 'owasp.json'), JSON.stringify({ edition: MAP.edition, sourceCommit: MAP.sourceCommit, scope: scan.scope || {}, tools: list(scan.tools), findings }, null, 2));
  for (const id of IDS) console.log(`${id} ${MAP.categories[id].name}: ${findings.filter((f) => f.category === id).length}`);
  const loose = findings.filter((f) => !f.category);
  console.log(`Unplaced: ${loose.length}. You decide where these belong.`);
  for (const f of loose.slice(0, 50)) console.log(`  ${f.id}  ${tidy(f.rule, 100)}  ${tidy(f.file, 200)}:${f.line}  ${f.cwe.join(', ') || 'no CWE'}${f.candidates ? `  could be ${f.candidates.join(' or ')}` : ''}`);
  if (loose.length > 50) console.log(`  ... and ${loose.length - 50} more in owasp.json`);
  return 0;
}

const git = (root, args) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 1 << 28 });

// null when file:line exists, else what is wrong. `at: "base"` cites a line that a diff deleted.
function wrongPlace(ref, root, base) {
  const at = `${ref && ref.file}:${ref && ref.line}`;
  if (!ref || !said(ref.file) || !Number.isInteger(ref.line) || ref.line < 1) return `${at} is not a file and line`;
  const file = path.resolve(root, ref.file);
  if (!within(root, file) || (ref.at !== 'base' && !within(real(root), real(file)))) return `${at} is outside the repository`;
  let text;
  try {
    text = ref.at === 'base' ? git(root, ['show', '--end-of-options', `${base}:./${path.relative(root, file).split(path.sep).join('/')}`]) : fs.readFileSync(file, 'utf8');
  } catch { return `${at} does not exist${ref.at === 'base' ? ' where the change started' : ''}`; }
  return text.replace(/\n$/, '').split('\n').length >= ref.line ? null : `${at} does not exist, the file is shorter`;
}

// Everything that stops this review from being an honest report.
function problemsIn(review, owasp, root) {
  const out = [], bad = (what) => out.push(what), hits = new Map(owasp.findings.map((h) => [h.id, h])), cats = review.categories || {}, findings = list(review.findings).filter((f) => f && typeof f === 'object');
  if (findings.length !== list(review.findings).length) bad('a finding is not an object');
  if (review.edition !== MAP.edition) bad(`edition is ${review.edition}, this check is for ${MAP.edition}`);
  if (!['full', 'diff', 'categories'].includes(review.mode)) bad('mode must be full, diff or categories');
  if (review.mode === 'diff' && !(said(review.base) && /^[\w./~^@{}-]+$/.test(review.base) && !review.base.startsWith('-'))) bad('a diff review needs base, the branch or commit it was compared with');
  let start = null; // where the branch left its base: the base may have moved on since
  if (review.mode === 'diff' && !out.some((p) => p.includes('needs base'))) try { start = git(root, ['merge-base', review.base, 'HEAD']).trim(); } catch { bad(`base ${review.base} does not exist here, or shares no history with this commit. A shallow clone needs its full history`); }
  let head;
  try { head = git(root, ['rev-parse', 'HEAD']).trim(); } catch { head = null; } // not a git repository
  if (review.commit && head && !head.startsWith(review.commit)) bad(`the review is of commit ${review.commit}, but the repository is at ${head}`);
  for (const id of Object.keys(cats)) if (!IDS.includes(id)) bad(`${id} is not a category`);

  const ids = new Set(), judged = new Map();
  for (const f of findings) {
    const no = (what) => bad(`finding ${f.id}: ${what}`);
    if (!said(f.id)) { bad('a finding has no id'); continue; }
    if (ids.has(f.id)) no('listed twice');
    ids.add(f.id);
    if (!IDS.includes(f.category)) no(`category ${f.category} is not A01 to A10`);
    if (list(f.alsoTouches).some((c) => !IDS.includes(c) || c === f.category)) no('alsoTouches must name other categories');
    if (!said(f.title)) no('has no title');
    if (!SEVERITIES.includes(f.severity)) no(`severity must be ${SEVERITIES.join(', ')}`);
    if (!VERDICTS.includes(f.verdict)) no(`verdict must be ${VERDICTS.join(', ')}`);
    const wrong = wrongPlace(f, root, start);
    if (wrong) no(wrong);
    for (const a of list(f.alsoAt)) { const w = wrongPlace(a, root, start); if (w) no(w); }
    const loudest = SEVERITIES.find((s) => list(f.scannerIds).some((id) => hits.has(id) && hits.get(id).severity === s));
    if (f.verdict !== 'FALSE_POSITIVE' && worse(loudest, f.severity) && !said(f.severityWhy)) no(`a scanner said ${loudest} and this says ${f.severity}, so it needs severityWhy`);
    if (f.verdict === 'FALSE_POSITIVE' && ['critical', 'high'].includes(loudest) && !SECOND_LOOK.includes(f.secondLook)) no(`dismisses a ${loudest} scanner hit, so secondLook must be ${SECOND_LOOK.join(', ')}`);
    if (f.verdict === 'TRUE_POSITIVE') {
      for (const k of ['attacker', 'impact', 'fix']) if (!said(f[k])) no(`a confirmed finding needs ${k}`);
      if (!list(f.steps).length) no('a confirmed finding needs the attacker\'s steps');
      if (['critical', 'high'].includes(f.severity) && !SECOND_LOOK.includes(f.secondLook)) no(`secondLook must be ${SECOND_LOOK.join(', ')}`);
    } else if (!said(f.reason)) no('needs a reason: why it is a false alarm, or which step is unproven');
    for (const s of list(f.scannerIds)) {
      if (!hits.has(s)) no(`scanner id ${s} is not in owasp.json`);
      else if (judged.has(s)) bad(`scanner id ${s} is in two findings, ${judged.get(s)} and ${f.id}`);
      judged.set(s, f.id);
    }
    if (f.placedBy === 'reviewer') { if (!said(f.placedWhy)) no('placed by the reviewer, so it needs placedWhy'); }
    else if (f.placedBy === 'cwe') { if (homes(f.cwe).join() !== f.category) no(`${list(f.cwe).join(', ') || 'no CWE'} does not belong to ${f.category} alone. If you moved it, set placedBy to reviewer and say why`); }
    else if (f.placedBy === 'tool type') { if (!list(f.scannerIds).length || list(f.scannerIds).some((s) => hits.has(s) && hits.get(s).category !== f.category)) no(`its scanner did not place it in ${f.category}. If you moved it, set placedBy to reviewer and say why`); }
    else no('placedBy must be cwe, tool type or reviewer');
  }

  const unjudged = owasp.findings.filter((h) => !judged.has(h.id));
  for (const id of IDS) {
    const c = cats[id], no = (what) => bad(`${id}: ${what}`);
    if (!c) { no('is missing. Every category needs an entry'); continue; }
    if (!STATUSES.includes(c.status)) { no(`status must be ${STATUSES.join(', ')}`); continue; }
    const own = findings.filter((f) => f.category === id), confirmed = own.filter((f) => f.verdict === 'TRUE_POSITIVE').length;
    const open = own.filter((f) => f.verdict === 'NEEDS_VERIFICATION').length + unjudged.filter((h) => h.category === id).length;
    const n = c.coverage;
    if (n && !(said(n.what) && Number.isInteger(n.read) && Number.isInteger(n.total) && n.read >= 0 && n.total > 0 && n.read <= n.total)) no('coverage needs what, and whole numbers for read and total');
    if (!n && ['A01', 'A07'].includes(id) && ['issues found', 'none found'].includes(c.status)) no('needs coverage: how many entry points were read, out of how many');
    for (const e of list(c.evidence)) { const wrong = wrongPlace(e, root, start); if (wrong) no(wrong); }
    if (confirmed && c.status !== 'issues found') no(`has ${confirmed} confirmed finding(s), so its status is "issues found"`);
    if (!confirmed && c.status === 'issues found') no('says issues found, but has no confirmed finding');
    if (['none found', 'partly checked'].includes(c.status) && !list(c.evidence).length) no(`"${c.status}" needs evidence: the file and line of what was read. A quiet scanner is not evidence`);
    if (c.status === 'none found') {
      if (open) no(`has ${open} open finding(s) nobody settled, so it cannot be "none found"`);
      if (list(c.notChecked).length || short(c)) no('part of it was not checked, so its status is "partly checked"');
      if (['A06', 'A09'].includes(id) && !list(review.questions).some((q) => q.category === id && said(q.answer))) no('code alone cannot show this. Without an answer from the user it is at best "partly checked"');
    }
    if (['partly checked', 'not checked', 'not applicable', 'not in scope'].includes(c.status) && !said(c.reason) && !list(c.notChecked).length) no(`"${c.status}" needs a reason`);
    if (c.status === 'not in scope' && review.mode === 'full') no('a full check leaves nothing out of scope');
    if (c.status === 'not in scope' && review.mode === 'diff' && (owasp.scope || {}).mode === 'diff' && unjudged.some((h) => h.category === id)) no('scanners found something here in the change itself, so it is in scope');
  }
  return { problems: out, unjudged };
}

// Text here comes from the repository, its scanners or an agent that read them. One line, secrets cut to their first
// 4 characters, no markup.
const mask = (v) => `${v.length < 16 ? '' : v.slice(0, 4)}… (${v.length} characters)`;
const redact = (v) => String(v)
  .replace(/\beyJ[\w-]+\.[\w-]+(?:\.[\w-]*)?/g, mask)
  .replace(/((?:key|token|secret|password|passwd)["']?\s*[=:]\s*["']?)([^\s&"'),]{6,})/gi, (_, k, s) => `${k}${/… \(/.test(s) ? s : mask(s)}`)
  .replace(/[A-Za-z0-9+_-]{20,}/g, (s) => (/^(AIza|sk_|pk_|rk_|gh[pousr]_|github_pat_|glpat-|AKIA|xox)/.test(s) || (/\d/.test(s) && /[a-z]/i.test(s)) ? mask(s) : s));
// eslint-disable-next-line no-control-regex
const tidy = (v, max = 600) => String(v ?? '').replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069]+/g, ' ').trim().slice(0, max);
const line = (v, max) => tidy(redact(v ?? ''), max);
const escape = (v) => v.replace(/</g, '&lt;').replace(/[\\`*_[\]>|]/g, '\\$&');
const md = (v, max) => escape(line(v, max));
// Names stay whole: a long file name can look like a key, and masking it would hide where the problem is.
const NAMES = ['file', 'severity', 'rule', 'id', 'base', 'scannerIds'], name = (v) => escape(tidy(v));
const clean = (v, key) => (typeof v === 'string' ? (NAMES.includes(key) ? tidy : line)(v, 2000) : Array.isArray(v) ? v.map((x) => clean(x, key)) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, clean(x, k)])) : v);

function markdown(r) {
  const out = [], rank = (a, b) => SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity) || a.category.localeCompare(b.category);
  const confirmed = r.findings.filter((f) => f.verdict === 'TRUE_POSITIVE').sort(rank), unsure = r.findings.filter((f) => f.verdict === 'NEEDS_VERIFICATION').sort(rank), alarms = r.findings.filter((f) => f.verdict === 'FALSE_POSITIVE');
  const urgent = confirmed.filter((f) => ['critical', 'high'].includes(f.severity)).slice(0, 3), at = (f) => `${name(f.file)}:${f.line}${f.at === 'base' ? ' (deleted by this change)' : ''}`;
  out.push(`## OWASP Top 10:${r.edition} check: ${md(r.repo)} (${r.mode}${r.base ? ` against ${name(r.base)}` : ''}, ${r.commit ? r.commit.slice(0, 12) : 'no commit'}${r.uncommitted ? ' with uncommitted changes' : ''}, ${r.date})`, '');
  out.push(urgent.length ? 'Do first:' : 'Do first: nothing urgent among what was checked', ...urgent.map((f, i) => `${i + 1}. ${md(f.title)} (${at(f)}): ${md(f.fix)}`), '');
  out.push(`Confirmed: ${confirmed.length}   Needs verification: ${unsure.length}   False alarms: ${alarms.length}   Scanner hits nobody judged: ${r.unjudged.length}`, '');
  if (r.leftOut) out.push(`Scanner hits left out with their categories: ${r.leftOut}`, '');
  out.push('| Category | Status | Findings | Checked by | Not checked |', '|---|---|---|---|---|');
  for (const id of IDS) {
    const c = r.categories[id], own = confirmed.filter((f) => f.category === id), gaps = [...list(c.notChecked), ...(c.reason ? [c.reason] : [])];
    const seen = [...list(c.checkedBy), ...(c.coverage ? [`${c.coverage.read} of ${c.coverage.total} ${c.coverage.what}`] : [])];
    out.push(`| ${id} ${MAP.categories[id].name} | ${c.status} | ${SEVERITIES.map((s) => [own.filter((f) => f.severity === s).length, s]).filter(([n]) => n).map(([n, s]) => `${n} ${s}`).join(', ') || '-'} | ${seen.map((x) => md(x)).join('; ') || '-'} | ${gaps.map((x) => md(x)).join('; ') || '-'} |`);
  }
  const show = (f) => {
    const placed = f.placedBy === 'reviewer' ? `placed by reviewer: ${md(f.placedWhy)}` : f.placedBy === 'tool type' ? 'placed by tool type' : '';
    out.push('', `**${name(f.id)} [${f.category}] [${f.severity}] ${md(f.title)}**`, `- **Where:** ${[at(f), list(f.cwe).map((c) => md(c)).join(', '), list(f.alsoTouches).length ? `also touches: ${f.alsoTouches.join(', ')}` : '', placed].filter(Boolean).join('   ')}`);
    if (list(f.alsoAt).length) out.push(`- **The same mistake in:** ${f.alsoAt.map(at).join(', ')}`);
    if (f.severityWhy) out.push(`- **Severity:** ${f.scannerSeverity ? `the scanner said ${f.scannerSeverity}: ` : ''}${md(f.severityWhy)}`);
    if (f.attacker) out.push(`- **Attacker and steps:** ${md(f.attacker)}: ${list(f.steps).map((s, i) => `(${i + 1}) ${md(s)}`).join(' ')}`);
    if (f.impact) out.push(`- **Impact:** ${md(f.impact)}`);
    if (f.reason) out.push(`- **Not proven yet:** ${md(f.reason)}`);
    if (f.fix) out.push(`- **Fix:** ${md(f.fix)}`);
    if (f.verdict === 'TRUE_POSITIVE' && f.secondLook) out.push(`- **Second look:** ${LOOKED[f.secondLook]}`);
  };
  out.push('', '### Findings, most severe first');
  if (!confirmed.length) out.push('', 'None confirmed.');
  confirmed.forEach(show);
  if (unsure.length) { out.push('', '### Needs verification'); unsure.forEach(show); }
  if (alarms.length) out.push('', '### False alarms', '', ...alarms.map((f) => `- ${f.category} ${at(f)} ${md(f.title)}: ${md(f.reason)}${f.secondLook ? ` (second look: ${LOOKED[f.secondLook]})` : ''}`));
  if (r.unjudged.length) out.push('', '### Scanner hits nobody judged', '', ...r.unjudged.slice(0, 50).map((h) => `- ${h.category || 'unplaced'} [${md(h.severity)}] ${name(h.file)}:${h.line} ${name(h.rule)}`), ...(r.unjudged.length > 50 ? [`- ... and ${r.unjudged.length - 50} more in owasp-report.json`] : []));
  const read = IDS.filter((id) => list(r.categories[id].evidence).length);
  if (read.length) out.push('', '### What was read', '', ...read.map((id) => {
    const e = r.categories[id].evidence;
    return `- ${id}: ${e.slice(0, 20).map((x) => `${at(x)}${x.note ? ` ${md(x.note)}` : ''}`).join('; ')}${e.length > 20 ? `; and ${e.length - 20} more in owasp-report.json` : ''}`;
  }));
  const asked = list(r.questions).filter((q) => !said(q.answer)), told = list(r.questions).filter((q) => said(q.answer)), ran = r.tools.filter((t) => t.status === 'ok' || t.status === 'partial'), not = r.tools.filter((t) => t.status !== 'ok');
  if (told.length) out.push('', 'Answered by the user, not checked:', ...told.map((q) => `- ${md(q.category)}: ${md(q.ask)} ${md(q.answer)}`));
  out.push('', 'Questions still open:', ...(asked.length ? asked.map((q) => `- ${md(q.category)}: ${md(q.ask)}`) : ['- none']));
  out.push('', `Tools: ${[...ran.map((t) => `${md(t.name)} ${md(t.version || '')}`.trim()), ...list(r.notes).map((n) => md(n))].join(', ') || 'none'}`, `Not run or partial: ${not.map((t) => `${md(t.name)} (${md(t.reason || t.status)})`).join(', ') || 'none'}`);
  out.push('', 'This is a check against a list of common risks, not proof of security. For a standard you can verify against, use the [OWASP ASVS](https://owasp.org/www-project-application-security-verification-standard/).', 'Category names and CWE lists: [OWASP Top 10](https://owasp.org/projects/top-ten), OWASP Foundation, CC BY-SA 4.0.', '');
  return out.join('\n');
}

function report(dir, repo) {
  // An earlier report must not outlive a review that is refused now: the gate would still pass it.
  for (const old of ['owasp-report.json', 'owasp-report.md']) fs.rmSync(path.join(dir, old), { force: true });
  const file = path.join(dir, 'owasp.json'), review = readJson(path.join(dir, 'review.json'));
  if (!review || typeof review !== 'object') throw new InputError('review.json is not an object');
  // No scan is allowed: the report then lists no tools.
  const owasp = fs.existsSync(file) ? readJson(file) : { tools: [], findings: [], scope: {} };
  const root = path.resolve(repo || owasp.scope.root || '.'), { problems, unjudged } = problemsIn(review, owasp, root);
  if (problems.length) throw new InputError(`review.json is not complete, so no report was written:\n${problems.map((p) => `  - ${line(p, 300)}`).join('\n')}`);
  let commit = null, uncommitted = false;
  try { commit = git(root, ['rev-parse', 'HEAD']).trim(); uncommitted = git(root, ['status', '--porcelain', '--', '.']).trim() !== ''; } catch { /* not a git repository */ }
  const severityOf = new Map(owasp.findings.map((h) => [h.id, h.severity]));
  const findings = list(review.findings).map((f) => ({ ...f, scannerSeverity: SEVERITIES.find((s) => worse(s, f.severity) && list(f.scannerIds).some((id) => severityOf.get(id) === s)) }));
  // Hits in categories that were left out on purpose are not open questions, but they are counted.
  const inScope = unjudged.filter((h) => !h.category || review.categories[h.category].status !== 'not in scope');
  const r = { ...clean({ repo: review.repo || path.basename(root), mode: review.mode, base: review.base, categories: review.categories, findings, questions: list(review.questions), notes: list(review.tools), tools: owasp.tools, unjudged: inScope }), leftOut: tally(unjudged.filter((h) => !inScope.includes(h))), edition: MAP.edition, commit, uncommitted, date: new Date().toISOString().slice(0, 10) };
  fs.writeFileSync(path.join(dir, 'owasp-report.json'), JSON.stringify(r, null, 2));
  fs.writeFileSync(path.join(dir, 'owasp-report.md'), markdown(r));
  console.log(`${path.join(dir, 'owasp-report.md')}\n${path.join(dir, 'owasp-report.json')}`);
  return 0;
}

function gate(dir, level) {
  const r = readJson(path.join(dir, 'owasp-report.json')), counts = (s) => SEVERITIES.indexOf(s) >= 0 && SEVERITIES.indexOf(s) <= SEVERITIES.indexOf(level);
  const confirmed = r.findings.filter((f) => f.verdict === 'TRUE_POSITIVE' && counts(f.severity));
  const unsure = [...r.findings.filter((f) => f.verdict === 'NEEDS_VERIFICATION' && counts(f.severity)), ...r.unjudged.filter((h) => counts(h.severity))];
  const skipped = IDS.filter((id) => r.categories[id].status === 'not checked'), withStatus = (...s) => IDS.filter((id) => s.includes(r.categories[id].status));
  const partly = IDS.filter((id) => { const c = r.categories[id]; return c.status === 'partly checked' || (c.status === 'issues found' && (list(c.notChecked).length || short(c))); });
  console.log(`Report of ${r.date} for ${r.commit ? r.commit.slice(0, 12) : 'no commit'}${r.uncommitted ? ' with uncommitted changes' : ''}`);
  if (withStatus('not in scope').length) console.log(`Left out: ${withStatus('not in scope').join(', ')}${r.leftOut ? `. Scanner hits nobody judged there: ${r.leftOut}` : ''}`);
  if (partly.length) console.log(`Only partly checked: ${partly.join(', ')}`);
  if (confirmed.length) { console.log(`FAIL: ${confirmed.length} confirmed finding(s) at ${level} or above`); return 1; }
  if (!withStatus('issues found', 'none found', 'partly checked', 'not checked').length) { console.log('COULD NOT DECIDE, which is not a pass: no category was checked'); return 2; }
  if (unsure.length || skipped.length) { console.log(`COULD NOT DECIDE, which is not a pass: ${[unsure.length ? `${unsure.length} finding(s) at ${level} or above without a verdict` : '', skipped.length ? `not checked: ${skipped.join(', ')}` : ''].filter(Boolean).join('; ')}`); return 2; }
  console.log(`PASS: no confirmed finding at ${level} or above in what was checked`);
  return 0;
}

function main(argv) {
  const [command, target, ...rest] = argv, flag = { map: '--out', report: '--repo', gate: '--fail-on' }[command];
  if (!flag || !target || target.startsWith('--') || (rest.length && (rest.length !== 2 || rest[0] !== flag))) throw new InputError(USAGE);
  const value = rest[1];
  if (command === 'map') { if (!value) throw new InputError(USAGE); return map(target, path.resolve(value)); }
  if (command === 'report') return report(path.resolve(target), value);
  if (value && !SEVERITIES.includes(value)) throw new InputError(USAGE);
  return gate(path.resolve(target), value || 'high');
}

if (require.main === module) {
  try { process.exitCode = main(process.argv.slice(2)); } catch (e) {
    // Never let a crash exit 1, which means a confirmed finding.
    console.error(e instanceof InputError ? e.message : `could not read the input, a field has the wrong shape: ${e.message}`);
    process.exitCode = 2;
  }
}
