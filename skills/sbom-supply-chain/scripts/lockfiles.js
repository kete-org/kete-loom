'use strict';

// Reads lockfiles that may have been written by an attacker. A package this misses is a package nobody checks, so
// each reader accepts only what the package manager itself writes, and stops with an error at any other line.
// Never make one skip a line it doesn't understand.

const path = require('path');
const { InputError, decode, merge, packageId, plain, readText } = require('./packages.js');

const MAX_BYTES = 100 * 1024 * 1024;

const hash = (alg, value) => `${alg.toUpperCase()}:${value}`;
// "sha512-<base64> sha1-<base64>". SHA-1 is kept as hex, the way registries and Yarn write it.
const integrity = (v) => String(v || '').split(/\s+/).map((h) => h.match(/^(sha\d+)-(.+)$/)).filter(Boolean).map((m) => hash(m[1], m[1] === 'sha1' ? Buffer.from(m[2], 'base64').toString('hex') : m[2]));
const pack = (type, name, version, hashes = [], urls = [], extra = {}) => ({ ...packageId(type, name, version), hashes, urls: urls.filter(Boolean).map(String), bare: !hashes.length, ...extra });

function stop(file, line, text) {
  throw new InputError(`${path.basename(file)}${line ? ` line ${line}` : ''} is not written the way its package manager writes it, so nothing in the file was accepted: ${plain(text).slice(0, 80)}. Regenerate the lockfile. If that changes nothing, a person has to read it.`);
}

// YAML and Yarn 1 end lines at a lone carriage return too.
const linesOf = (text) => text.replace(/^\uFEFF/, '').split(/\r\n|\r|\n/);

function npmLock(text, file) {
  let doc;
  try { doc = JSON.parse(text.replace(/^\uFEFF/, '')); } catch { throw new InputError(`${file} is not valid JSON.`); }
  if (!doc || !doc.packages) throw new InputError(`${file} is an old npm lockfile (version 1). Refresh it with: npm install --package-lock-only --ignore-scripts`);
  const entries = Object.entries(doc.packages), known = new Set(entries.map(([, e]) => e && e.resolved));
  // Version 2 repeats everything in an older form that npm 6 reads. The two must agree.
  const legacy = (deps) => { for (const [n, e] of Object.entries(deps || {})) { if (!e || (e.resolved && !known.has(e.resolved)) || (/:/.test(String(e.version).replace(/^(npm|file):/, '')) && !known.has(e.version))) stop(file, 0, `"dependencies" and "packages" disagree about ${n}`); legacy(e.dependencies); } };
  legacy(doc.dependencies);
  // Bundled packages come inside another one, so they have no hash of their own.
  const bundled = (p, e) => { if (!e.inBundle || e.resolved) return false; for (let i = p.lastIndexOf('/node_modules/'); i > 0; i = p.lastIndexOf('/node_modules/', i - 1)) if ((doc.packages[p.slice(0, i)] || {}).bundleDependencies) return true; return false; };
  return entries.filter(([p]) => p.includes('node_modules/')).filter(([p, e]) => {
    if (!e || typeof e !== 'object') stop(file, 0, p);
    return !(e.link && !/^[a-z+]+:/i.test(e.resolved || '')); // a folder of this repository
  }).map(([p, e]) => pack('npm', e.name || p.slice(p.lastIndexOf('node_modules/') + 13), e.version, integrity(e.integrity), [e.resolved], { dev: Boolean(e.dev || e.devOptional), optional: Boolean(e.optional || e.devOptional), script: Boolean(e.hasInstallScript), unhashed: !integrity(e.integrity).length && !bundled(p, e) }));
}

const PNPM_KEY = /^ {2}(?:'([^']+)'|([\w.~/][^\s'"{},[\]]*)):( \{\})?$/;

function pnpmLock(text, file) {
  const out = [], keys = new Set(), snapshots = [];
  let section, entry, nested;
  linesOf(text).forEach((l, i) => {
    const bad = () => stop(file, i + 1, l);
    if (!l) return;
    if (/^\S/.test(l)) {
      const m = l.match(/^([A-Za-z]+):(.*)$/);
      if (!m && l !== '---') bad();
      section = m && m[1];
      entry = nested = null;
      if (['packages', 'snapshots'].includes(section) && !['', ' {}'].includes(m[2])) bad();
      return;
    }
    if (!section) bad();
    if (section !== 'packages' && section !== 'snapshots') return;
    const depth = l.search(/[^ ]/);
    if (depth === 2) {
      const m = l.match(PNPM_KEY), id = m && (m[1] || m[2]).match(/^\/?(@?[^@(]+)@([^(]+)(?:\(.*\))?$/);
      if (!id) bad();
      const key = `${id[1]}@${id[2]}`;
      nested = false;
      if (section === 'snapshots') { snapshots.push([key, i + 1]); entry = {}; return; }
      if (m[3]) bad();
      keys.add(key);
      entry = pack('npm', id[1], id[2]);
      out.push(entry);
      return;
    }
    if (depth === 4 && entry) {
      const m = l.match(/^ {4}([A-Za-z]+):(?: (.+))?$/);
      if (!m) bad();
      nested = !m[2] || /^[|>]/.test(m[2]);
      if (section === 'snapshots') return;
      if (m[1] === 'version') {
        const v = (m[2] || '').match(/^'?([^'"\s]+)'?$/);
        if (!v) bad();
        Object.assign(entry, packageId('npm', entry.name.slice(4), v[1])); // the key of a git or tarball package holds its address
      }
      if (m[1] === 'resolution') {
        const body = (m[2] || '').match(/^\{(.+)\}$/), r = {};
        if (!body || entry.read) bad();
        for (const part of body[1].split(', ')) {
          const kv = part.match(/^([A-Za-z]+): (?:'([^']*)'|([\w.~/+=-][^\s'"{}[\]]*))$/);
          if (!kv || kv[1] in r) bad();
          r[kv[1]] = kv[2] ?? kv[3];
        }
        if (!r.integrity && !r.tarball && !r.repo && !r.directory) bad();
        entry.read = true;
        entry.local = Boolean(r.directory) && !r.tarball && !r.repo;
        entry.hashes = integrity(r.integrity);
        entry.bare = entry.unhashed = !entry.hashes.length;
        entry.urls = [r.tarball, r.repo && `${r.repo}#${r.commit || ''}`].filter(Boolean);
      }
      return;
    }
    if (!(depth >= 6 && nested)) bad();
  });
  for (const p of out) if (!p.read) stop(file, 0, `${p.key} has no resolution`);
  for (const [key, line] of snapshots) if (!keys.has(key)) stop(file, line, `${key} is used but not described`);
  return out.filter((p) => !p.local);
}

const NPM_NAME = /^(?:@[\w.~-]+\/)?[\w.~-]+$/;

// Splits a Yarn file into entries: { line, keys, fields }. `sep` is what stands between a field and its value.
function yarnEntries(text, file, sep, fields) {
  const out = [];
  let entry, nested;
  linesOf(text).forEach((l, i) => {
    if (l.length > 100000) stop(file, i + 1, 'a very long line');
    if (!l || l.startsWith('#')) return;
    const bad = () => stop(file, i + 1, l);
    if (/^\S/.test(l)) {
      const parts = l.endsWith(':') ? l.slice(0, -1).match(/"[^"\\]*"|[^\s",]+|, /g) : null;
      if (!parts || parts.join('') !== l.slice(0, -1) || parts.some((p, n) => (p === ', ') !== (n % 2 === 1)) || parts.length % 2 === 0) bad();
      entry = { line: i + 1, keys: parts.filter((p) => p !== ', ').flatMap((p) => p.replace(/^"|"$/g, '').split(', ')), fields: {} };
      nested = false;
      out.push(entry);
      return;
    }
    if (/^ {2}\S/.test(l) && entry) {
      const m = l.match(/^ {2}([A-Za-z]+)(.*)$/);
      if (!m || m[1] in entry.fields) bad();
      nested = m[2] === ':';
      entry.fields[m[1]] = '';
      if (nested) { if (fields.includes(m[1])) bad(); return; }
      const v = m[2].startsWith(sep) && m[2].slice(sep.length).match(/^(?:"([^"\\]*)"|([^\s"'&*!|>{}[\]#][^"]*[^\s"]|[^\s"'&*!|>{}[\]#]))$/);
      if (!v) bad();
      entry.fields[m[1]] = v[1] ?? v[2];
      return;
    }
    if (!(/^ {4}/.test(l) && nested)) bad();
  });
  return out;
}

function yarnLock(text, file) {
  if (!/^__metadata:$/m.test(text)) {
    return yarnEntries(text, file, ' ', ['name', 'version', 'resolved', 'integrity']).flatMap(({ line, keys, fields }) => {
      if (!fields.version) stop(file, line, keys.join(', '));
      if (!fields.resolved) { // only a folder or file of this repository has no address
        const tarball = keys.map((k) => (k.match(/^@?[^@]+@(file:.*\.(?:tgz|tar|gz))$/i) || [])[1]).find(Boolean);
        if (keys.every((k) => /^@?[^@]+@(link|file):/.test(k))) return tarball ? [pack('npm', keys[0].match(/^(@?[^@]+)@/)[1], fields.version, [], [tarball])] : [];
        stop(file, line, `${keys.join(', ')} has no address`);
      }
      // Every key gets this entry, so each name in the header is a package of its own. `name` only adds one.
      const names = new Set(keys.map((k) => (k.match(/^@?[^@]+@npm:(@?[^@]+)(?:@|$)/) || k.match(/^(@?[^@]+)@/) || [])[1]).filter((n) => !fields.name || (n && NPM_NAME.test(n))));
      if (fields.name) names.add(fields.name);
      const sha1 = (fields.resolved || '').match(/#([0-9a-f]{40})$/);
      return [...names].map((n) => {
        if (!n || !NPM_NAME.test(n)) stop(file, line, keys.join(', '));
        const hashes = [...integrity(fields.integrity), ...(sha1 && !/^git|\.git#/.test(fields.resolved) ? [hash('sha1', sha1[1])] : [])];
        return pack('npm', n, fields.version, hashes, [fields.resolved], { unhashed: !hashes.length });
      });
    });
  }
  // Yarn 2+ writes very long keys as `? "key"` with the colon on the next line.
  return yarnEntries(text.replace(/^\? (".*")\r?\n:$/gm, '$1:'), file, ': ', ['version', 'resolution', 'checksum']).flatMap(({ line, keys, fields }) => {
    if (keys[0] === '__metadata') return [];
    const m = (fields.resolution || '').match(/^(@?[^@]+)@([a-z+]+:)?(.*)$/);
    if (!m || !NPM_NAME.test(m[1]) || !fields.version) stop(file, line, keys.join(', '));
    let [, name, protocol = '', rest] = m;
    if (['workspace:', 'link:', 'portal:'].includes(protocol)) return []; // a folder of this repository
    // A patch changes a package that is listed as well; the patch file itself is in the repository.
    while (protocol === 'patch:') { const inner = decode(rest.split('#')[0]).match(/^(@?[^@]+)@(npm:|patch:)(.+)$/); if (!inner || inner[1] !== name) stop(file, line, fields.resolution); [, , protocol, rest] = inner; }
    const urls = [];
    if (protocol === 'npm:') {
      const cut = rest.indexOf('::'), version = cut < 0 ? rest : rest.slice(0, cut), extra = [...new URLSearchParams(cut < 0 ? '' : rest.slice(cut + 2))];
      if (version !== fields.version) stop(file, line, `${fields.resolution} is not version ${fields.version}`);
      if (extra.length > 1 || extra.some(([k]) => k !== '__archiveUrl')) stop(file, line, fields.resolution);
      if (extra.length) urls.push(extra[0][1]);
    } else urls.push(`${protocol}${rest}`.replace(/#(?:commit=|.*&commit=)/, '#'));
    // Yarn hashes its own archive, so this only compares with a value made under the same cache version.
    const sum = fields.checksum;
    return [pack('npm', name, fields.version, sum ? [sum.includes('/') ? sum.replace('/', ':') : hash('yarn', sum)] : [], urls)];
  });
}

// A TOML reader for uv, Poetry and Cargo lockfiles. Anything it doesn't know is an error, never skipped.
function parseToml(text, file) {
  const root = Object.create(null);
  let at = 0, table = root;
  const fail = () => stop(file, text.slice(0, at).split('\n').length, text.slice(at, at + 80));
  const take = (re) => { re.lastIndex = at; const m = re.exec(text); if (m) at = re.lastIndex; return m; };
  const space = () => take(/[ \t]*/y);
  const gap = () => take(/(?:[ \t\n]|\r\n|#[^\n\r]*)*/y); // inside arrays
  const lineEnd = () => { take(/[ \t]*(?:#[^\n\r]*)?/y); if (at < text.length && !take(/\r?\n/y)) fail(); };
  const string = () => {
    let m = take(/"""([^\\]*?)"""(?!")/y) || take(/'''([^]*?)'''(?!')/y);
    if (m) return m[1];
    if (text.startsWith('"""', at) || text.startsWith("'''", at)) fail();
    if ((m = take(/'([^'\n\r]*)'/y))) return m[1];
    if ((m = take(/"((?:[^"\\\n\r]|\\[^\n\r])*)"/y))) { try { return JSON.parse(`"${m[1].replace(/\t/g, '\\t')}"`); } catch { fail(); } }
    return null;
  };
  const key = () => { const s = string(); if (s !== null) return s; const m = take(/[\w-]+/y); return m ? m[0] : fail(); };
  const keys = () => { const out = [key()]; for (space(); take(/\./y); space()) { space(); out.push(key()); } return out; };
  const set = (into, names, v) => {
    names.forEach((n, i) => {
      if (i < names.length - 1) { into[n] ??= Object.create(null); into = into[n]; if (typeof into !== 'object') fail(); return; }
      if (n in into) fail();
      into[n] = v;
    });
  };
  const value = () => {
    const s = string();
    if (s !== null) return s;
    if (take(/\[/y)) {
      const out = [];
      for (gap(); !take(/\]/y); gap()) { out.push(value()); gap(); if (!take(/,/y)) { if (!take(/\]/y)) fail(); break; } }
      return out;
    }
    if (take(/\{/y)) {
      const out = Object.create(null);
      for (gap(); !take(/\}/y); gap()) { const k = keys(); if (!take(/=/y)) fail(); space(); set(out, k, value()); gap(); if (!take(/,/y)) { if (!take(/\}/y)) fail(); break; } }
      return out;
    }
    const m = take(/[+\-\w.:]+/y);
    return m ? m[0] : fail();
  };
  take(/\uFEFF/y);
  while (at < text.length) {
    if (take(/[ \t]*(?:#[^\n\r]*)?\r?\n/y)) continue;
    space();
    if (at >= text.length) break;
    const many = take(/\[\[/y);
    if (many || take(/\[/y)) {
      space();
      const names = keys();
      if (!take(many ? /\]\]/y : /\]/y)) fail();
      let into = root;
      names.forEach((n, i) => {
        const last = i === names.length - 1;
        if (last && many) { into[n] ??= []; if (!Array.isArray(into[n])) fail(); into[n].push(Object.create(null)); } else into[n] ??= Object.create(null);
        into = Array.isArray(into[n]) ? into[n][into[n].length - 1] : into[n];
        if (!into || typeof into !== 'object') fail();
      });
      table = into;
    } else {
      const names = keys();
      if (!take(/=/y)) fail();
      space();
      set(table, names, value());
    }
    lineEnd();
  }
  return root;
}

const digest = (v) => { const m = String(v || '').match(/^([\w-]+):(.+)$/); return m ? [hash(m[1], m[2])] : []; };
function tomlPackages(text, file) {
  const doc = parseToml(text, file), rows = doc.package || [];
  if (!Array.isArray(rows)) stop(file, 0, 'package');
  for (const p of rows) if (typeof p.name !== 'string' || !p.name) stop(file, 0, 'a package without a name');
  return { doc, rows };
}

function uvLock(text, file) {
  return tomlPackages(text, file).rows.filter((p) => {
    const kinds = Object.keys(p.source || {}).filter((k) => k !== 'subdirectory');
    if (kinds.length !== 1 || !['registry', 'git', 'url', 'path', 'directory', 'editable', 'virtual'].includes(kinds[0])) stop(file, 0, `the source of ${p.name}`);
    return !['virtual', 'editable', 'directory'].includes(kinds[0]); // a folder of this repository
  }).map((p) => {
    const files = [p.sdist, ...(p.wheels || [])].filter(Boolean), source = p.source;
    const hashes = files.flatMap((f) => digest(f.hash));
    return pack('pypi', p.name, p.version, hashes, [source.registry, source.git, source.url, source.path, ...files.flatMap((f) => [f.url, f.path])], { unhashed: files.length > hashes.length });
  });
}

function poetryLock(text, file) {
  const { doc, rows } = tomlPackages(text, file), old = (doc.metadata && doc.metadata.files) || {};
  return rows.filter((p) => !(p.source && p.source.type === 'directory')).map((p) => {
    const files = p.files || old[p.name] || [], s = p.source || {}, hashes = files.flatMap((f) => digest(f.hash));
    return pack('pypi', p.name, p.version, hashes, [s.url && (s.type === 'file' ? `file:${s.url}` : `${s.url}${s.resolved_reference ? `#${s.resolved_reference}` : ''}`)], { unhashed: files.length > hashes.length });
  });
}

function cargoLock(text, file) {
  const { doc, rows } = tomlPackages(text, file), old = doc.metadata || {};
  // No source: a crate of this workspace.
  return rows.filter((p) => 'source' in p).map((p) => { const sum = p.checksum || old[`checksum ${p.name} ${p.version} (${p.source})`]; return pack('cargo', p.name, p.version, sum && sum !== '<none>' ? [hash('sha256', sum)] : [], [p.source]); });
}

function goMod(text, file, notes, odd) {
  const out = [];
  let block;
  text.split(/\r?\n/).forEach((raw, i) => {
    const l = raw.replace(/\/\/.*$/, '').trim();
    if (!l) return;
    if (block && l === ')') { block = null; return; }
    const open = !block && l.match(/^(\w+)\s*\($/);
    if (open) { block = open[1]; return; }
    const verb = block || l.split(/\s/)[0], rest = block ? l : l.slice(verb.length).trim();
    if (verb === 'replace') odd.push(`replace ${rest}`);
    if (verb !== 'require') return;
    const m = rest.match(/^"?([^\s"]+)"?\s+(v\S+)$/);
    if (!m) stop(file, i + 1, raw);
    out.push(pack('golang', m[1], m[2]));
  });
  return out;
}

const goSum = (text, file) => text.split(/\r?\n/).flatMap((l, i) => {
  if (!l.trim()) return [];
  const f = l.trim().split(/\s+/);
  if (f.length !== 3 || !/^v/.test(f[1]) || !/^h\d:/.test(f[2])) stop(file, i + 1, l);
  return f[1].endsWith('/go.mod') ? [] : [pack('golang', f[0], f[1], [f[2]])];
});

// Reads lines the way pip does: Python's line ends, a comment line never continues, a trailing \ joins the next.
function requirements(text, file, notes, odd) {
  notes.push(`${path.basename(file)} holds only what was written in it; packages those bring in are checked only if they are listed too.`);
  // pip obeys an encoding comment, which could turn a harmless comment into a package.
  const codings = text.split('\n').slice(0, 2).flatMap((l) => [...l.matchAll(/coding[:=]\s*([-\w.]+)/g)]);
  if (codings.some((m) => !/^(utf-?8|(us-)?ascii)$/i.test(m[1])) || text.includes('\uFFFD')) stop(file, 0, 'it is not plain UTF-8');
  const joined = [];
  let held = '';
  // eslint-disable-next-line no-control-regex
  for (const l of text.replace(/^\uFEFF/, '').split(/\r\n|[\n\r\v\f\x1c-\x1e\x85\u2028\u2029]/)) {
    const comment = /^\s*#/.test(l);
    if (l.endsWith('\\') && !comment) { held += l.slice(0, -1); continue; }
    joined.push(held + (comment ? ` ${l}` : l));
    held = '';
  }
  if (held) joined.push(held);
  const out = [];
  for (const raw of joined) {
    if (raw.length > 100000) stop(file, 0, 'a very long line');
    const l = raw.replace(/(^|\s)#.*$/, '').replace(/\s+/g, ' ').trim();
    if (!l) continue;
    const hashes = [...l.matchAll(/\s--hash[= ]\s*(sha\d+:[0-9A-Za-z]+)(?=\s|$)/g)].flatMap((m) => digest(m[1]));
    const line = l.replace(/\s--hash[= ]\s*sha\d+:[0-9A-Za-z]+(?=\s|$)/g, '').trim();
    const url = line.match(/^([A-Za-z0-9][\w.-]*)\s*(?:\[[\w\s,.-]*\])?\s*@\s*(\S+)(?:\s+;.*)?$/);
    if (url) { out.push(pack('pypi', url[1], '', hashes, [url[2]], { loose: true })); continue; }
    const m = line.match(/^([A-Za-z0-9][\w.-]*)\s*(?:\[[\w\s,.-]*\])?\s*(\(?[<>=!~][^;@]*)?(?:;.*)?$/);
    if (!m) { odd.push(l); continue; }
    const exact = (m[2] || '').match(/(?:^|[(,\s])={2,3}\s*([\w.!+-]+)\s*(?=[,)]|$)/);
    out.push(pack('pypi', m[1], exact ? exact[1] : '', hashes, [], { loose: !exact }));
  }
  return out;
}

const LOCKS = [
  [/^(package-lock|npm-shrinkwrap)\.json$/, npmLock],
  [/^pnpm-lock\.yaml$/, pnpmLock],
  [/^yarn\.lock$/, yarnLock],
  [/^uv\.lock$/, uvLock],
  [/^poetry\.lock$/, poetryLock],
  [/^Cargo\.lock$/, cargoLock],
  [/^go\.mod$/, goMod],
  [/^go\.sum$/, goSum],
  [/\.(txt|in)$/, requirements], // any name: they include each other
];

// notes: things to tell the reader. odd: lines that change what gets installed but name no package to check.
// pip: read it as a requirements file, whatever its name.
function readLock(file, notes = [], odd = [], text = readText(file), pip = false) {
  const known = pip ? [null, requirements] : LOCKS.find(([name]) => name.test(path.basename(file)));
  if (!known) throw new InputError(`${file}: this script reads package-lock.json, npm-shrinkwrap.json, pnpm-lock.yaml, yarn.lock, uv.lock, poetry.lock, Cargo.lock, go.mod, go.sum and pip requirements (.txt, .in). Compare other lockfiles by hand and say so in the report.`);
  if (text.length > MAX_BYTES) throw new InputError(`${file} is too large to check.`);
  const found = known[1](text, file, notes, odd);
  return merge(found);
}

module.exports = { integrity, hash, readLock };
