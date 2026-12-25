#!/usr/bin/env node
'use strict';

// Reports what a shipped build gives away to anyone who has a copy. Read-only; never runs the build.
//   node exposure.js <file|folder> [--json] [--fail-on high|medium|low]
// Credentials are reported by rule and location only. Exit codes: 0 done, 1 something at or above --fail-on, 2 bad usage or nothing to read.

const fs = require('fs');
const path = require('path');
const { openFile, fromBuffer, identify, members, walk, printable, NATIVE_TYPES, ZIP_TYPES } = require('./container');

// The provider-specific rules of skills/security-review/scripts/scan-secrets.js; tests keep them in sync.
// Its two generic rules (JWT, "secret = ...") are left out: minified code matches them constantly.
const RULES = [
  ['AWS access key', /\b(AKIA|ASIA)[0-9A-Z]{16}\b/g],
  ['GitHub token', /\b(ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36,}\b|\bgithub_pat_[A-Za-z0-9_]{60,}\b/g],
  ['Anthropic API key', /\bsk-ant-[A-Za-z0-9_-]{20,}\b/g],
  ['OpenAI API key', /\bsk-(proj-)?[A-Za-z0-9_-]{32,}\b/g],
  ['Paystack secret key', /\bsk_(live|test)_[a-f0-9]{40}\b/g],
  ['Stripe live key', /\b(sk|rk)_live_[A-Za-z0-9]{20,}\b/g],
  ['Slack token', /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/g],
  ['Google API key', /\bAIza[0-9A-Za-z_-]{35}\b/g],
  ['Private key block', /-----BEGIN (RSA |EC |OPENSSH |DSA |PGP )?PRIVATE KEY-----/g],
  ['Connection string with password', /\b(postgres(ql)?|mysql|mongodb(\+srv)?|redis|amqp):\/\/[^\s:@/]+:[^\s@/]{3,}@/gi],
];
// Compiled formats store strings back to back, so a key there has no word boundary around it.
const GLUED = RULES.map(([label, re]) => [label, new RegExp(re.source.replace(/\\b/g, ''), re.flags)]);
const mixed = (s) => /[a-z]/.test(s) && /[A-Z]/.test(s) && /\d/.test(s);
const PLACEHOLDER = /(example|placeholder|changeme|your[_-]|xxxx|dummy|fake|<[^<>]{1,100}>|\$\{|:(password|passwd|pass|pwd|secret)@)/i;
// Key-parsing code holds the PEM header alone; a leaked key has its base64 body (or PEM headers, then the body) after it.
const KEY_BODY = /^(\s|\\[rn]|["'+`,]|[\w-]+: [^\n\\]{1,100}(\n|\\n))*[A-Za-z0-9+/]{40}/;
const real = (label, m, s, glued) => !PLACEHOLDER.test(m[0].slice(0, 300)) && (!glued || label !== 'OpenAI API key' || mixed(m[0].slice(3, 43))) && (label !== 'Private key block' || KEY_BODY.test(s.slice(m.index + m[0].length, m.index + m[0].length + 400)));
const BUILD_PATH = /(\/Users\/|\/home\/|[A-Za-z]:\\Users\\)[^\\/\0\s"'<>|:*?]{1,64}[\\/][^\0\s"'<>|]/;
const DEBUG_FILE = /\.(pdb|dbg|debug)$|\.dSYM\//i;
const DEV_FILE = /(^|\/)(\.env(\.[\w-]+)*|\.npmrc|\.pypirc|\.netrc|\.git\/config|id_(rsa|ed25519|ecdsa)|[^/]+\.(p12|pfx|jks|keystore))$/i;
const DEV_TEMPLATE = /\.env\.(example|sample|template)$/i;
const FUSE = 'dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX';

const CHECKS = [
  ['credentials', 'high', 'Take the credential out of the build, revoke it, and issue a new one. Anything shipped is public.'],
  ['developer-files', 'high', 'Exclude the file from packaging, and revoke anything it held.'],
  ['source-map-sources', 'high', 'Stop shipping maps that embed the original source; upload them to your error tracker instead.'],
  ['source-maps', 'medium', 'Leave source maps out of the release: they give back file and variable names.'],
  ['debug-files', 'medium', 'Keep debug symbols on a symbol server, not in the release.'],
  ['build-paths', 'low', 'Strip build paths (Go -trimpath, Rust --remap-path-prefix, MSVC /PDBALTPATH): they show user and project names.'],
  ['electron-run-as-node', 'high', 'Turn the RunAsNode fuse off with @electron/fuses.'],
  ['electron-node-options', 'medium', 'Turn the EnableNodeOptionsEnvironmentVariable fuse off.'],
  ['electron-inspect', 'medium', 'Turn the EnableNodeCliInspectArguments fuse off.'],
  ['electron-asar-integrity', 'medium', 'Turn the EnableEmbeddedAsarIntegrityValidation fuse on.'],
  ['electron-only-asar', 'medium', 'Turn the OnlyLoadAppFromAsar fuse on.'],
];
// Fuse check -> [position in the wire, the state that leaves the app open]
const FUSES = { 'electron-run-as-node': [0, '1'], 'electron-node-options': [2, '1'], 'electron-inspect': [3, '1'], 'electron-asar-integrity': [4, '0'], 'electron-only-asar': [5, '0'] };
const LEVELS = ['low', 'medium', 'high'];
const NOT_ASSESSED = ['code signing and hardened runtime', 'compiler hardening (PIE, stack canaries, CFG)', 'Android manifest flags such as debuggable', 'text stored as UTF-16', 'whether a credential found is still live'];

const BLOCK = 4 * 1024 * 1024, OVERLAP = 8192, SHOWN = 50, UNREAD_SHOWN = 200;
const BUDGET = 8 * 1024 * 1024 * 1024;
const PATH_TYPES = new Set([...NATIVE_TYPES, 'wasm', 'static-library']);
const CLOSED = new Set(['gzip', 'xz', 'zstd', '7z', 'rar', 'cab', 'squashfs', 'deb', 'tar', 'dmg', 'ole', 'uimage', 'android-boot']);
// Formats whose high entropy is normal, or that hold no compressed text worth opening.
const PLAIN = new Set(['text', 'empty', 'dex', 'java-class', 'wasm', 'sqlite', 'static-library', 'gguf', 'png', 'jpeg', 'gif', 'woff', 'ogg', 'mp3', 'icns', 'media']);

function entropy(b) {
  const counts = new Array(256).fill(0);
  for (const x of b) counts[x]++;
  return -counts.reduce((s, n) => (n ? s + (n / b.length) * Math.log2(n / b.length) : s), 0);
}

// Most of up to 32 samples look compressed or encrypted.
function looksPacked(src) {
  const size = 16384, n = Math.min(32, Math.ceil(src.size / size));
  let high = 0;
  for (let i = 0; i < n; i++) {
    const b = src.read(n === 1 ? 0 : Math.floor((i * (src.size - size)) / (n - 1)), size);
    if (b.length >= 1024 && entropy(b) > 7.5) high++;
  }
  return high > n / 2;
}

// A self-extracting program: a zip directory near the end of an executable.
function hasZipTail(src) {
  const b = src.read(Math.max(0, src.size - 65557), 65557), at = b.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6]));
  if (at < 0 || at + 22 > b.length) return false;
  const count = b.readUInt16LE(at + 10);
  return b.readUInt32LE(at + 4) === 0 && count > 0 && count === b.readUInt16LE(at + 8) && b.readUInt32LE(at + 12) >= 46 * count;
}

function whyClosed(src, type, name) {
  if (CLOSED.has(type) || /\.br$/i.test(name)) return `${CLOSED.has(type) ? type : 'brotli'} is not opened; unpack it and audit the folder`;
  if (NATIVE_TYPES.has(type) && hasZipTail(src)) return 'a program with a zip attached; unpack it and audit the folder';
  if (!PLAIN.has(type) && looksPacked(src)) return 'mostly compressed or encrypted data (an installer or packed program?)';
  return null;
}

function audit(root, { budget = BUDGET } = {}) {
  const hits = Object.fromEntries(CHECKS.map(([id]) => [id, []])), counts = {}, unread = [], fuses = [];
  let examined = 0, native = 0, withPaths = 0, unreadCount = 0, unpacked = 0;
  const missed = (where, why) => { if (unreadCount++ < UNREAD_SHOWN) unread.push({ where, why }); };
  const add = (id, where, detail) => {
    counts[id] = (counts[id] || 0) + 1;
    if (hits[id].length < SHOWN) hits[id].push(detail ? { where, detail } : { where });
  };

  function content(src, where, type) {
    const seen = new Set(), glued = type !== 'text';
    for (let pos = 0; pos < src.size; pos += BLOCK) {
      // Each block starts a little early, so a value lying across two blocks is seen whole.
      const from = Math.max(0, pos - OVERLAP), s = src.read(from, pos - from + BLOCK).toString('latin1');
      for (const [label, re] of glued ? GLUED : RULES) {
        if (seen.has(label)) continue;
        for (const m of s.matchAll(re)) if (real(label, m, s, glued)) { seen.add(label); add('credentials', where, label); break; }
      }
      if (!seen.has('inline') && /sourceMappingURL=data:application\/json/.test(s)) { seen.add('inline'); add('source-maps', where, 'inline map; decode it to see whether it embeds the source'); }
      if (!seen.has('path') && PATH_TYPES.has(type) && BUILD_PATH.test(s)) { seen.add('path'); add('build-paths', where); }
      for (let at = s.indexOf(FUSE); at >= 0; at = s.indexOf(FUSE, at + 1)) {
        const wire = at + FUSE.length, key = `fuse${from + at}`;
        if (seen.has(key) || s.charCodeAt(wire) !== 1) continue; // the text also occurs without a wire after it
        const length = s.charCodeAt(wire + 1), states = s.substr(wire + 2, length);
        if (states.length < length) continue; // cut by the block's end; the next block starts earlier and has it whole
        if (!/^[01r]+$/.test(states)) continue;
        seen.add(key);
        fuses.push({ where, states });
      }
    }
  }

  function sourceMap(src, where, type) {
    if (src.size > 64 * 1024 * 1024) throw new Error('source map larger than 64 MB');
    const raw = src.read(0, src.size).toString('utf8').replace(/^\)\]\}'[^\n]*\n/, '');
    if (!/^\s*\{/.test(raw)) { if (type === 'text') add('debug-files', where, 'linker map'); return; }
    let map;
    try { map = JSON.parse(raw); } catch { missed(where, 'source map is not valid JSON'); return; }
    if (typeof map.mappings !== 'string' && !Array.isArray(map.sections)) return;
    const parts = [map, ...(Array.isArray(map.sections) ? map.sections.map((x) => (x && x.map) || {}) : [])];
    const withText = parts.some((p) => Array.isArray(p.sourcesContent) && p.sourcesContent.some((t) => typeof t === 'string' && t !== ''));
    add(withText ? 'source-map-sources' : 'source-maps', where);
  }

  function visit(src, where, depth) {
    const slashed = where.replace(/\\/g, '/');
    examined++;
    const type = identify(src);
    if (NATIVE_TYPES.has(type)) native++;
    if (PATH_TYPES.has(type)) withPaths++;
    if (DEBUG_FILE.test(slashed)) add('debug-files', slashed);
    if (DEV_FILE.test(slashed.replace(/!\//g, '/')) && !DEV_TEMPLATE.test(slashed)) add('developer-files', slashed);
    let list = null;
    if (depth < 4) list = members(src, type);
    else if (ZIP_TYPES.has(type) || type === 'asar') missed(slashed, 'packages nested too deeply');
    if (list) {
      for (const m of list) {
        // The unpacked files of an asar are read from disk when the folder holding them is audited.
        if (m.unpacked && depth === 0 && folder && fs.existsSync(path.join(root, `${where}.unpacked`))) continue;
        const inner = `${slashed}!/${m.name}`;
        if ((unpacked += m.unpacked ? 0 : m.size) > budget) { missed(slashed, `unpacked more than ${budget} bytes; the rest was not read`); return; }
        try { visit(fromBuffer(m.read()), inner, depth + 1); } catch (e) { missed(inner, e.message); }
      }
      return;
    }
    const closed = whyClosed(src, type, slashed);
    if (closed) missed(slashed, closed);
    if (/\.map$/i.test(slashed)) sourceMap(src, slashed, type);
    content(src, slashed, type);
  }

  const folder = fs.statSync(root).isDirectory();
  const found = folder ? walk(root) : { files: [root], skipped: 0, unread: [] };
  for (const u of found.unread) missed(u.where, u.why);
  for (const file of found.files) {
    const where = folder ? path.relative(root, file) : path.basename(file);
    let src;
    try { src = openFile(file); visit(src, where, 0); } catch (e) { missed(where, e.code || e.message); } finally { if (src) src.close(); }
  }
  for (const [id, [i, open]] of Object.entries(FUSES)) for (const f of fuses) if (f.states[i] === open) add(id, f.where);

  const checks = CHECKS.map(([id, severity, fix]) => {
    const h = hits[id], fuse = id in FUSES;
    let status = h.length ? 'exposed' : unreadCount ? 'unknown' : id === 'build-paths' && !withPaths ? 'not-applicable' : 'not-found';
    if (fuse && !h.length) status = fuses.length && fuses.every((f) => '01'.includes(f.states[FUSES[id][0]] || '?')) ? 'not-found' : fuses.length || unreadCount ? 'unknown' : 'not-applicable';
    return { id, status, severity, count: counts[id] || 0, found: h, ...(h.length ? { fix } : {}) };
  });
  return { target: path.basename(path.resolve(root)), checks, coverage: { files: examined, native, links_skipped: found.skipped, unread_count: unreadCount, unread, not_assessed: NOT_ASSESSED } };
}

function main(argv) {
  const usage = () => { console.error('Usage: node exposure.js <file|folder> [--json] [--fail-on high|medium|low]'); return 2; };
  let target, failOn, json = false;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--json') json = true;
    else if (argv[i] === '--fail-on') { failOn = argv[++i]; if (!LEVELS.includes(failOn)) return usage(); }
    else if (argv[i].startsWith('--') || target) return usage();
    else target = argv[i];
  }
  if (!target) return usage();
  let r;
  try { r = audit(target); } catch (e) { console.error(`exposure: ${e.message}`); return 2; }
  if (!r.coverage.files) { console.error(`exposure: no file could be read in ${target}`); return 2; }
  if (json) console.log(JSON.stringify(r, null, 2));
  else {
    // One printed line per call, so a name in the build can't add lines of its own.
    const say = (line) => console.log(printable(line));
    for (const c of r.checks) {
      if (c.status === 'not-applicable') continue;
      say(`${c.status.padEnd(9)}  ${c.severity.padEnd(6)}  ${c.id}${c.count ? ` (${c.count})` : ''}`);
      for (const f of c.found.slice(0, 10)) say(`             ${f.where}${f.detail ? `  ${f.detail}` : ''}`);
      if (c.count > 10) console.log(`             … ${c.count - 10} more (--json lists up to 50)`);
      if (c.fix) console.log(`             fix: ${c.fix}`);
    }
    const u = r.coverage.unread;
    console.log(`\nRead ${r.coverage.files} files and package members. ${r.coverage.links_skipped ? `Skipped ${r.coverage.links_skipped} links or special files. ` : ''}${r.coverage.unread_count ? `Could not read ${r.coverage.unread_count}, so "unknown" is not a pass:` : r.coverage.links_skipped ? '' : 'Everything found was read.'}`);
    for (const x of u.slice(0, 10)) say(`  ${x.where}: ${x.why}`);
    console.log(`Not assessed: ${NOT_ASSESSED.join('; ')}.\nThis lists what a copy of the build gives away. It does not show that the build is secure.`);
  }
  return failOn && r.checks.some((c) => c.status === 'exposed' && LEVELS.indexOf(c.severity) >= LEVELS.indexOf(failOn)) ? 1 : 0;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));
module.exports = { audit, RULES };
