'use strict';

// Shared by sbom-check.js and lock-diff.js: where a package comes from, and what public services say about it.
// Only names of packages from a public registry are sent, and only when --lookup is given.

const { decode } = require('./packages.js');

const PUBLIC = { npm: ['registry.npmjs.org'], pypi: ['pypi.org', 'files.pythonhosted.org'], cargo: ['github.com/rust-lang/crates.io-index', 'index.crates.io'], golang: ['proxy.golang.org'] };
const ECOSYSTEM = { npm: 'npm', pypi: 'PyPI', cargo: 'crates.io', golang: 'Go' };
const FORGE = /^(codeload\.)?(github\.com|gitlab\.com|bitbucket\.org|codeberg\.org)$/;
const BATCH = 500;

const typeOf = (p) => p.name.slice(0, p.name.indexOf('/'));
const nameOf = (p) => p.raw || p.name.slice(p.name.indexOf('/') + 1);

// Where an address really leads, read the way package managers read it. null: a file, a shorthand, or something odd.
// `text` leaves out the parts that change with every version.
function address(url, type) {
  // eslint-disable-next-line no-control-regex
  if (/[\\\s\u0000-\u001f]/.test(url)) return null;
  let u;
  try { u = new URL(String(url).replace(/^(?:git|registry|sparse)\+/, '').replace(/^git@([\w.-]+):(?=[\w.])/, 'ssh://git@$1/')); } catch { return null; }
  if (!['https:', 'http:', 'git:', 'ssh:'].includes(u.protocol) || !['', 'git'].includes(u.username) || u.password) return null;
  const file = decode(u.pathname);
  if (/\\|\/\/|(^|\/)\.\.?(\/|$)/.test(file) || !u.hostname) return null;
  const host = u.host.replace(/^registry\.yarnpkg\.com$/, 'registry.npmjs.org'), open = u.protocol === 'http:' || u.protocol === 'git:';
  const registry = type === 'npm' && file.includes('/-/');
  const rest = registry ? file.slice(0, file.indexOf('/-/')) : type === 'pypi' && !FORGE.test(host) ? '' : file.replace(/\/$/, '').split('/').slice(0, 3).join('/').replace(/\.git$/, '');
  return { host, open, registry, file, git: /^git|\.git$/.test(url.split('#')[0]) || u.protocol === 'ssh:', ref: u.hash.slice(1), text: `${type === 'cargo' && url.startsWith('git+') ? 'git ' : ''}${open ? 'http://' : ''}${host}${rest}` };
}
const addresses = (p) => (p.urls || []).map((u) => address(u, typeOf(p)));
const isPublic = (a, type) => Boolean(a) && !a.open && !a.git && (type !== 'npm' || a.registry) && (PUBLIC[type] || []).some((h) => (h.includes('/') ? a.text === h : a.host === h));

// Is this npm address the file of exactly this package and version?
function isOwnFile(a, p) {
  const name = nameOf(p), base = name.split('/').pop();
  return [base, name].some((n) => {
    const end = `/${name}/-/${n}-${p.version}.tgz`;
    return a.host === 'registry.npmjs.org' ? a.file === end : a.file.endsWith(end) && (name.startsWith('@') || !/\/@[^/]+$/.test(a.file.slice(0, -end.length)));
  });
}

const isHidden = (p, hidden) => hidden.some((x) => nameOf(p).startsWith(x) || p.name.startsWith(x));
// May this name be sent to a public service?
const askable = (p, hidden) => Boolean(PUBLIC[typeOf(p)] && p.version && !isHidden(p, hidden) && addresses(p).every((a) => isPublic(a, typeOf(p))));

async function getJson(url, fetch, body) {
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetch(url, { headers: { accept: 'application/json', 'content-type': 'application/json', 'user-agent': 'lock-diff' }, signal: AbortSignal.timeout(30000), ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}) });
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } catch (e) {
      if (attempt) throw e;
    }
  }
}

// Asks the OSV database about each package: Map of key -> { malicious: [ids], other: number }.
// Throws unless the answer covers every package: a short answer would look like good news.
async function reported(packages, fetch) {
  const out = new Map();
  for (let i = 0; i < packages.length; i += BATCH) {
    const part = packages.slice(i, i + BATCH);
    const doc = await getJson('https://api.osv.dev/v1/querybatch', fetch, { queries: part.map((p) => ({ package: { name: nameOf(p), ecosystem: ECOSYSTEM[typeOf(p)] }, version: p.version })) });
    const results = (doc && doc.results) || [];
    if (results.length !== part.length || results.some((r) => r && r.next_page_token)) throw new Error('the answer was incomplete');
    results.forEach((r, n) => {
      const ids = ((r && r.vulns) || []).map((v) => String(v.id));
      if (ids.length) out.set(part[n].key, { malicious: ids.filter((id) => id.startsWith('MAL-')), other: ids.filter((id) => !id.startsWith('MAL-')).length });
    });
  }
  return out;
}

module.exports = { addresses, address, askable, getJson, isHidden, isOwnFile, isPublic, nameOf, reported, typeOf };
