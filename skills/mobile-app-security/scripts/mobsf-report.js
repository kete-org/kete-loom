#!/usr/bin/env node
'use strict';

// Turns MobSF and mobsfscan reports into one list of candidates to triage, and compares it with an earlier list.
//   node mobsf-report.js <scan.json>... [--out <findings.json>] [--previous <findings.json>] [--fail-on high|warning]
// Reads files written by mobsf-scan.js, a MobSF JSON report (API or "report_json"), or `mobsfscan --json`.
// Secrets are masked everywhere: raw reports quote them, even inside error messages.
// "Not checked" lists what the scanners skipped without saying so. Severity is the scanner's label, not the risk.
// --fail-on exits 1 for findings at or above that level; with --previous, only for new ones.
// Exit codes: 0 done, 1 --fail-on matched, 2 bad input.

const fs = require('fs');
const crypto = require('crypto');

const LEVEL = { high: 'high', error: 'high', warning: 'warning', info: 'info' };
const ORDER = ['high', 'warning', 'info'];
// Folders MobSF 4.7 treats as libraries and leaves out of its code rules. An app whose own package starts
// with one of these is skipped too, and the scan log still says "completed".
const SKIPPED = ['com/google/', 'androidx', 'okhttp', 'com/android/', 'com/squareup', 'com/twitter/', 'org/apache/', 'org/chromium/', 'com/facebook', 'com/instabug', 'kotlin', 'org/jetbrains/', 'io/flutter/'];

const mask = (v) => `${v.length < 16 ? '' : v.slice(0, 4)}… (${v.length} characters)`; // the start of a short secret is most of it
function redact(text) {
  return String(text)
    .replace(/\b((?:api_?)?key|token|secret|password|passwd)=([^\s&"'),]{6,})/gi, (_, k, v) => `${k}=${mask(v)}`)
    .replace(/[A-Za-z0-9+_-]{20,}/g, (v) => (/^(AIza|sk_|pk_|gh[pousr]_|AKIA|xox)/.test(v) || (/\d/.test(v) && /[a-z]/i.test(v)) ? mask(v) : v));
}
// App text is untrusted: one line, no control characters, no markup, no table breaks.
// eslint-disable-next-line no-control-regex
const plain = (text, max) => String(text ?? '').replace(/<\/?[a-z][^>]*>/gi, '').replace(/\u001b\[[0-9;]*[A-Za-z]/g, '').replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e]+/g, ' ').replace(/\|/g, '/').trim().slice(0, max);
const line = (text, max = 160) => redact(plain(text, 2000)).slice(0, max);

const list = (v) => (Array.isArray(v) ? v : []);
const entries = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.entries(v) : []);

// The same class has different paths in the source tree and in the decompiled app.
function classOf(file) {
  const m = file.match(/(?:^|\/)src\/[^/]+\/(?:java|kotlin)\/(.+)$/);
  return (m ? m[1] : file).replace(/\.(java|kt)$/, '');
}

function finding(from, area, f) {
  const severity = LEVEL[String(f.severity).toLowerCase()];
  if (!severity) return null; // "good" and "secure" are passes, not findings
  // Rule names and paths stay whole: they identify the finding, and masking could make two of them equal.
  const file = plain(f.file, 300), rule = f.rule ? plain(f.rule, 120) : line(f.title, 120), at = plain(f.at, 300);
  const id = crypto.createHash('sha256').update([rule, file ? classOf(file) : at].join('|')).digest('hex').slice(0, 12);
  const where = file ? `${file}${f.lines ? `:${line(f.lines, 60)}` : ''}` : at;
  return { id, rule, area, severity, title: line(f.title || f.rule), where: where ? [where] : [], description: line(f.description, 400), cwe: line(f.cwe, 80), masvs: line(f.masvs, 40), from: [from] };
}

function fromSource(r) {
  const out = [];
  for (const [rule, v] of entries(r.results)) {
    const m = v.metadata || {}, base = { rule: rule.replace('_kotlin_', '_'), title: rule.replace(/_/g, ' '), ...m, file: undefined };
    const byFile = new Map();
    for (const f of list(v.files)) {
      const file = String(f.file_path).replace(/^\/(w|src)\//, '');
      byFile.set(file, [...(byFile.get(file) || []), list(f.match_lines)[0]]);
    }
    if (!byFile.size) out.push(finding('source', 'missing protection', base));
    for (const [file, lines] of byFile) out.push(finding('source', 'code', { ...base, file, lines: [...new Set(lines)].join(',') }));
  }
  return out;
}

function fromApp(r) {
  const out = [], add = (area, f) => out.push(finding('app', area, f));
  for (const [severity, description, title] of list(r.certificate_analysis?.certificate_findings)) add('signing', { severity, description, title });
  for (const f of list(r.manifest_analysis?.manifest_findings)) add('manifest', { ...f, at: list(f.component).join(' ') });
  for (const f of list(r.network_security?.network_findings)) add('network', { severity: f.severity, rule: 'network_security_config', title: f.description, at: list(f.scope).join(' ') });
  for (const f of list(r.ats_analysis?.ats_findings)) add('network', { ...f, title: f.issue });
  for (const [title, f] of entries(r.binary_analysis?.findings)) add('binary', { ...f, title, description: f.detailed_desc });
  for (const b of [...list(r.binary_analysis), ...list(r.dylib_analysis), ...list(r.framework_analysis), ...(r.macho_analysis ? [r.macho_analysis] : [])]) {
    // One finding per check, listing every library it applies to. "info" here means the check passed.
    for (const [check, f] of entries(b)) {
      if (!f || !f.severity || f.severity === 'info') continue;
      const one = finding('app', 'binary', { rule: `binary_${check}`, title: `${check.replace(/_/g, ' ')}: ${f.description}`, severity: f.severity, description: f.description });
      if (one) out.push({ ...one, where: [plain(b.name, 300)] });
    }
  }
  for (const f of list(r.firebase_urls)) if (f && f.title) add('network', f);
  for (const group of [r.code_analysis?.findings, r.js_analysis?.findings]) {
    for (const [rule, v] of entries(group)) for (const [file, lines] of entries(v.files)) add('code', { ...v.metadata, rule, title: rule.replace(/_/g, ' '), file, lines });
  }
  return out;
}

function secretsOf(r) {
  const named = [];
  let unnamed = 0;
  for (const s of list(r.secrets)) {
    const m = String(s).match(/^"?([^":]{1,80})"?\s*:\s*"?(.+?)"?$/s);
    if (m) named.push({ name: line(m[1], 80), value: mask(m[2]) }); else unnamed++;
  }
  return { named, unnamed };
}

// What the reader would otherwise take as "checked and fine".
function gapsOf(kind, kete, r) {
  const gaps = [];
  if (kind === 'source') {
    if (!kete) gaps.push('This report does not say how many files were read. Scan with mobsf-scan.js, which counts them.');
    for (const [lang, n] of entries(kete?.unread)) gaps.push(`${n} ${lang} files: mobsfscan has no rules for ${lang}.`);
    gaps.push(...list(kete?.notes).map((n) => line(n, 300)));
    if (list(r.errors).length) gaps.push(`${r.errors.length} files or rules had errors, for example: ${line(r.errors[0].message, 200)}`);
    return { gaps, codeRead: true };
  }
  const files = list(r.files).join('\n'), ios = !r.package_name && Boolean(r.bundle_id);
  const pkg = String(r.package_name || '').replace(/\./g, '/') + '/';
  const skipped = !ios && SKIPPED.some((p) => pkg.startsWith(p));
  const empty = [r.code_analysis?.findings, r.android_api, r.permission_mapping].every((v) => !entries(v).length);
  if (ios) gaps.push('The compiled code: MobSF reads an IPA\'s settings, symbols and strings, not its Swift or Objective-C. Scan the source too.');
  else if (skipped || empty) gaps.push(`The app's own code: MobSF's code rules returned nothing${skipped ? `, because it treats ${line(r.package_name)} as a library` : ''}. Scan the source instead.`);
  if (/libflutter\.so|Flutter\.framework/.test(files)) gaps.push('Flutter code: the Dart part is compiled and MobSF does not analyse it.');
  if (/libil2cpp\.so|libmonodroid|assemblies\.blob/.test(files)) gaps.push('.NET or Unity code: MobSF does not analyse the C# part.');
  const suppressed = ['manifest_summary', 'summary'].reduce((n, k) => n + ((r.manifest_analysis?.[k] || {}).suppressed || 0) + ((r.code_analysis?.[k] || {}).suppressed || 0), 0);
  if (suppressed) gaps.push(`${suppressed} findings were hidden by suppressions in MobSF.`);
  for (const l of list(r.logs)) if (l.exception) gaps.push(`Step failed: ${line(l.status, 120)}`);
  return { gaps, codeRead: !ios && !skipped && !empty };
}

function build(files) {
  const scans = [], findings = new Map(), secrets = { named: [], unnamed: 0 };
  for (const file of files) {
    const data = JSON.parse(fs.readFileSync(file, 'utf8')), kete = data && data.kete, r = kete ? data.report : data;
    const kind = r && r.results && typeof r.results === 'object' ? 'source' : r && r.md5 && r.file_name ? 'app' : null;
    if (!kind) throw new Error(`${file} is not a MobSF or mobsfscan JSON report`);
    scans.push({ kind, target: line(kete ? kete.target : r.file_name || 'unknown'), app: line(r.package_name || r.bundle_id || ''), files: kete?.files, tool: line(kete?.image || r.mobsfscan_version || r.version, 200), ...gapsOf(kind, kete, r) });
    for (const f of (kind === 'source' ? fromSource : fromApp)(r)) {
      if (!f) continue;
      const old = findings.get(f.id);
      if (!old) { findings.set(f.id, f); continue; }
      old.where = [...new Set([...old.where, ...f.where])];
      old.from = [...new Set([...old.from, ...f.from])].sort();
      if (ORDER.indexOf(f.severity) < ORDER.indexOf(old.severity)) old.severity = f.severity;
    }
    const s = secretsOf(r);
    secrets.named.push(...s.named); secrets.unnamed += s.unnamed;
  }
  const sorted = [...findings.values()].sort((a, b) => ORDER.indexOf(a.severity) - ORDER.indexOf(b.severity) || a.area.localeCompare(b.area) || a.id.localeCompare(b.id));
  return { scans, findings: sorted, secrets };
}

function compare(now, before) {
  if (!before || !Array.isArray(before.findings) || !Array.isArray(before.scans)) throw new Error('--previous must be a file this script wrote');
  const names = (x) => new Set(x.scans.map((s) => s.app).filter(Boolean)), a = names(now), b = names(before);
  if (a.size && b.size && ![...a].some((n) => b.has(n))) throw new Error(`--previous is for a different app (${[...b].join(', ')})`);
  const ids = new Set(now.findings.map((f) => f.id)), old = new Set(before.findings.map((f) => f.id));
  // Gone means every kind of scan that found it ran again and still read that part.
  const looked = (f) => f.from.every((kind) => now.scans.some((s) => s.kind === kind && (kind === 'source' || f.area !== 'code' || s.codeRead)));
  const missing = before.findings.filter((f) => !ids.has(f.id));
  // Only the kinds scanned both times: rescanning just the source is not a version change.
  const sameTools = now.scans.every((s) => { const o = before.scans.filter((b) => b.kind === s.kind); return !o.length || o.some((b) => b.tool === s.tool); });
  return { added: now.findings.filter((f) => !old.has(f.id)), gone: missing.filter(looked), notRechecked: missing.filter((f) => !looked(f)), sameTools };
}

function print(r) {
  const count = (fs_) => ORDER.map((s) => `${fs_.filter((f) => f.severity === s).length} ${s}`).join(', ');
  const table = (rows) => ['| Id | Label | Area | What | Where |', '|---|---|---|---|---|', ...rows.map((f) => `| ${f.id} | ${f.severity} | ${f.area} | ${f.title} | ${f.where.slice(0, 2).join(' ; ') || '-'}${f.where.length > 2 ? ` (+${f.where.length - 2})` : ''} |`)].join('\n');
  const out = [`Scans: ${r.scans.map((s) => `${s.kind} ${s.target}${s.files ? ` (${s.files} files)` : ''}`).join('; ')}`, `Candidates to triage: ${count(r.findings)}`];
  out.push('', 'Not checked:', ...[...new Set(r.scans.flatMap((s) => s.gaps))].map((g) => `- ${g}`), '- Server-side rules, logins, payments logic, and behaviour while the app runs.');
  if (r.compared) {
    const c = r.compared;
    out.push('', `Since last time: ${c.added.length} new, ${c.gone.length} no longer reported, ${c.notRechecked.length} not rechecked${c.sameTools ? '' : '. The scanner version changed, so some differences may come from the tool'}`);
    if (c.added.length) out.push('', 'New:', table(c.added));
    if (c.gone.length) out.push('', 'No longer reported (confirm each in the code):', table(c.gone));
  } else {
    const top = r.findings.filter((f) => f.severity !== 'info');
    if (top.length) out.push('', table(top));
  }
  if (r.secrets.named.length || r.secrets.unnamed) out.push('', `Possible secrets in the built app (${r.secrets.unnamed} unnamed string${r.secrets.unnamed === 1 ? '' : 's'} not listed):`, ...r.secrets.named.map((s) => `- ${s.name}: ${s.value}`));
  console.log(out.join('\n'));
}

function main(argv) {
  const args = [...argv], take = (flag) => { const i = args.indexOf(flag); return i < 0 ? undefined : args.splice(i, 2)[1]; };
  const out = take('--out'), previous = take('--previous'), failOn = take('--fail-on');
  if (!args.length || args.some((a) => a.startsWith('--')) || (failOn !== undefined && !['high', 'warning'].includes(failOn))) {
    console.error('Usage: node mobsf-report.js <scan.json>... [--out <findings.json>] [--previous <findings.json>] [--fail-on high|warning]');
    return 2;
  }
  try {
    const r = build(args);
    if (previous) r.compared = compare(r, JSON.parse(fs.readFileSync(previous, 'utf8')));
    if (out) fs.writeFileSync(out, JSON.stringify(r, null, 2) + '\n', { mode: 0o600 });
    print(r);
    const gate = failOn ? ORDER.slice(0, ORDER.indexOf(failOn) + 1) : [];
    return (r.compared ? r.compared.added : r.findings).some((f) => gate.includes(f.severity)) ? 1 : 0;
  } catch (e) {
    console.error(`mobsf-report: ${e.message}`);
    return 2;
  }
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));
