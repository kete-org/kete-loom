'use strict';

// Shared by sbom-check.js and lock-diff.js: where a package comes from, and what public services say about it.
// Only names of packages from a public registry are sent, and only when --lookup is given.

const { decode } = require('./packages.js');

const PUBLIC = { npm: ['registry.npmjs.org'], pypi: ['pypi.org', 'files.pythonhosted.org'], cargo: ['github.com/rust-lang/crates.io-index', 'index.crates.io'] };
const ECOSYSTEM = { npm: 'npm', pypi: 'PyPI', cargo: 'crates.io' };
const FORGE = /^(codeload\.)?(github\.com|gitlab\.com|bitbucket\.org|codeberg\.org)$/;
const BATCH = 500;

const typeOf = (p) => p.name.slice(0, p.name.indexOf('/'));
const nameOf = (p) => p.name.slice(p.name.indexOf('/') + 1);

// Where a package comes from, without the parts that change with every version. Drops user names and passwords.
function place(url, type) {
  const m = String(url).replace(/^(?:git|registry|sparse)\+/, '').replace(/^git@([^:/]+):/, 'ssh://$1/').match(/^([a-z+]+):\/\/(?:[^@/]*@)?([^/?#]+)\/?([^?#]*)/i);
  if (!m) return null; // a local path
  const host = m[2].toLowerCase().replace(/^registry\.yarnpkg\.com$/, 'registry.npmjs.org'), open = /^(http|git)$/i.test(m[1]) ? 'http://' : '';
  const file = decode(m[3]), registry = type === 'npm' && file.includes('/-/');
  const rest = registry ? file.slice(0, file.indexOf('/-/')) : type === 'pypi' && !FORGE.test(host) ? '' : file.split('/').slice(0, 2).join('/').replace(/\.git$/, '');
  return { host, registry, open: Boolean(open), text: `${open}${host}${rest ? `/${rest}` : ''}` };
}
const places = (p) => (p.urls || []).map((u) => place(u, typeOf(p))).filter(Boolean);
const isPublic = (q, type) => (PUBLIC[type] || []).some((h) => (h.includes('/') ? q.text === h : q.host === h && !q.open));

// May this name be sent to a public service?
const askable = (p, hidden) => Boolean(PUBLIC[typeOf(p)] && p.version && !hidden.some((x) => nameOf(p).startsWith(x) || p.name.startsWith(x)) && places(p).every((q) => isPublic(q, typeOf(p))));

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

module.exports = { askable, getJson, isPublic, nameOf, places, reported, typeOf };
