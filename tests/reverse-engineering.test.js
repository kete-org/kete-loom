'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { spawnSync } = require('child_process');

const SKILLS = path.join(__dirname, '..', 'skills');
const TRIAGE = path.join(SKILLS, 'reverse-engineering', 'scripts', 'triage.js');
const CASEBOOK = path.join(SKILLS, 'reverse-engineering', 'scripts', 'casebook.js');
const EXPOSURE = path.join(SKILLS, 'release-exposure-audit', 'scripts', 'exposure.js');
const PARITY = path.join(SKILLS, 'clean-room-rebuild', 'scripts', 'parity.js');
const KEY = `sk_live_${'a1'.repeat(20)}`;

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'kl-re-'));
const run = (script, args, cwd) => spawnSync(process.execPath, [script, ...args], { cwd, encoding: 'utf8' });
const json = (r) => { try { return JSON.parse(r.stdout); } catch { throw new Error(`not JSON (exit ${r.status}): ${r.stdout}${r.stderr}`); } };
function put(dir, name, data) {
  const file = path.join(dir, name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, data);
  return file;
}

function zip(members, { deflate = true } = {}) {
  const locals = [], central = [];
  let at = 0;
  for (const [name, text] of Object.entries(members)) {
    const raw = Buffer.from(text), body = deflate ? zlib.deflateRawSync(raw) : raw, n = Buffer.from(name);
    const l = Buffer.alloc(30); l.writeUInt32LE(0x04034b50, 0); l.writeUInt16LE(deflate ? 8 : 0, 8); l.writeUInt32LE(body.length, 18); l.writeUInt32LE(raw.length, 22); l.writeUInt16LE(n.length, 26);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(deflate ? 8 : 0, 10); c.writeUInt32LE(body.length, 20); c.writeUInt32LE(raw.length, 24); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(at, 42);
    locals.push(l, n, body); central.push(c, n);
    at += 30 + n.length + body.length;
  }
  const cd = Buffer.concat(central), end = Buffer.alloc(22), count = Object.keys(members).length;
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(count, 8); end.writeUInt16LE(count, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(at, 16);
  return Buffer.concat([...locals, cd, end]);
}

function asar(members) {
  const files = {}, bodies = [];
  let at = 0;
  for (const [name, text] of Object.entries(members)) {
    const parts = name.split('/'), b = Buffer.from(text);
    let node = files;
    for (const p of parts.slice(0, -1)) node = (node[p] = node[p] || { files: {} }).files;
    node[parts[parts.length - 1]] = { size: b.length, offset: String(at) };
    bodies.push(b); at += b.length;
  }
  const h = Buffer.from(JSON.stringify({ files })), padded = Buffer.concat([h, Buffer.alloc((4 - (h.length % 4)) % 4)]);
  const head = Buffer.alloc(16);
  head.writeUInt32LE(4, 0); head.writeUInt32LE(padded.length + 8, 4); head.writeUInt32LE(padded.length + 4, 8); head.writeUInt32LE(h.length, 12);
  return Buffer.concat([head, padded, ...bodies]);
}

const elf = (rest = Buffer.alloc(0)) => { const b = Buffer.alloc(64); b.write('\x7fELF', 0, 'latin1'); b[4] = 2; b[5] = 1; b.writeUInt16LE(0x3e, 18); return Buffer.concat([b, rest]); };

test('both skills ship the same container reader', () => {
  const [a, b] = ['reverse-engineering', 'release-exposure-audit'].map((s) => fs.readFileSync(path.join(SKILLS, s, 'scripts', 'container.js'), 'utf8'));
  assert.strictEqual(a, b);
});

test('exposure uses the same credential patterns as scan-secrets', () => {
  const scanner = fs.readFileSync(path.join(SKILLS, 'security-review', 'scripts', 'scan-secrets.js'), 'utf8');
  for (const [label, re] of require(EXPOSURE).RULES) assert.ok(scanner.includes(`['${label}', ${re.toString().replace(/g(?=[a-z]*$)/, '')}]`), label);
});

test('triage names a file by its bytes, not its extension', () => {
  const dir = tmp();
  const fat = Buffer.alloc(32); fat.writeUInt32BE(0xcafebabe, 0); fat.writeUInt32BE(2, 4);
  const cls = Buffer.alloc(32); cls.writeUInt32BE(0xcafebabe, 0); cls.writeUInt32BE(61, 4);
  const cases = {
    'photo.png': [elf(), 'elf'], 'fat': [fat, 'mach-o-universal'], 'A.class': [cls, 'java-class'],
    'a.bin': [zip({ 'AndroidManifest.xml': 'x', 'classes.dex': 'y' }), 'apk'], 'b.bin': [zip({ 'META-INF/MANIFEST.MF': 'x' }), 'jar'],
    'c.bin': [zip({ 'Payload/X.app/Info.plist': 'x' }), 'ipa'], 'd.bin': [asar({ 'package.json': '{}' }), 'asar'],
    'm.wasm': [Buffer.from('\0asm\x01\0\0\0', 'latin1'), 'wasm'], 'lfs.exe': ['version https://git-lfs.github.com/spec/v1\noid sha256:0\nsize 5\n', 'git-lfs-pointer'],
    'x.js': ['console.log(1)\n', 'text'], 'odd': [Buffer.from([1, 2, 3, 0, 9, 250]), 'unknown'], 'none': ['', 'empty'],
  };
  for (const [name, [data, type]] of Object.entries(cases)) {
    const r = json(run(TRIAGE, [put(dir, name, data), '--json']));
    assert.strictEqual(r.type, type, name);
    assert.match(r.sha256, /^[0-9a-f]{64}$/);
  }
});

test('triage recognises a .NET assembly, a PyInstaller program and UPX packing', () => {
  const dir = tmp();
  const pe = Buffer.alloc(512); pe.write('MZ', 0, 'latin1'); pe.writeUInt32LE(0x80, 0x3c); pe.write('PE\0\0', 0x80, 'latin1'); pe.writeUInt16LE(0x8664, 0x84); pe.writeUInt16LE(0x20b, 0x98); pe.writeUInt32LE(16, 0x98 + 108); pe.writeUInt32LE(0x2000, 0x98 + 112 + 14 * 8);
  assert.strictEqual(json(run(TRIAGE, [put(dir, 'a.exe', pe), '--json'])).type, 'dotnet');
  const py = json(run(TRIAGE, [put(dir, 'py', elf(Buffer.from('MEI\x0c\x0b\x0a\x0b\x0e' + '\0'.repeat(80), 'latin1'))), '--json']));
  assert.ok(py.hints.some((h) => /PyInstaller/.test(h)));
  const upx = json(run(TRIAGE, [put(dir, 'upx', elf(Buffer.from('UPX!'))), '--json']));
  assert.ok(upx.hints.some((h) => /UPX/.test(h)));
});

test('triage reports high entropy as a place to look, never as proof of encryption', () => {
  const noise = Buffer.alloc(131072);
  for (let i = 0, x = 1; i < noise.length; i++) { x = (Math.imul(x, 1103515245) + 12345) >>> 0; noise[i] = x >>> 23; }
  const r = json(run(TRIAGE, [put(tmp(), 'n', noise), '--json']));
  assert.ok(r.entropy > 7.5, String(r.entropy));
  assert.ok(r.hints.some((h) => /compressed or encrypted.*not proof/.test(h)));
});

test('triage summarises a folder without following links, and rejects bad arguments', () => {
  const dir = tmp();
  put(dir, 'app/run', elf()); put(dir, 'app/app.asar', asar({ 'a.js': '1' }));
  if (process.platform !== 'win32') fs.symlinkSync('/', path.join(dir, 'app', 'root'));
  const r = json(run(TRIAGE, [path.join(dir, 'app'), '--json']));
  assert.deepStrictEqual(r.files.map((f) => f.type).sort(), ['asar', 'elf']);
  assert.strictEqual(run(TRIAGE, []).status, 2);
  assert.strictEqual(run(TRIAGE, [path.join(dir, 'missing')]).status, 2);
});

const book = (over = {}) => ({
  target: { name: 'demo', sha256: 'a'.repeat(64), authority: 'we wrote it', purpose: 'interoperability', may_run: false },
  evidence: [
    { id: 'E1', source: 'static', where: 'demo@0x40', what: 'string "retry=3"', how: 'strings -t x demo', coverage: 'partial' },
    { id: 'E2', source: 'static', where: 'all 12 modules', what: 'no import of net', how: 'grep', coverage: 'complete' },
  ],
  findings: [{ claim: 'The default retry count is 3', confidence: 'inferred', evidence: ['E1'] }],
  unknowns: [{ question: 'Does the server override it?', settle: 'capture one run' }],
  ...over,
});
function check(b, ...args) { return run(CASEBOOK, ['check', put(tmp(), 'casebook.json', JSON.stringify(b)), ...args]); }

test('casebook accepts findings that rest on recorded evidence', () => {
  const r = check(book());
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /1 finding.*2 evidence.*1 open/);
});

test('casebook refuses claims that go further than their evidence', () => {
  const bad = [
    [{ findings: [{ claim: 'x', confidence: 'observed', evidence: [] }] }, /no evidence/],
    [{ findings: [{ claim: 'x', confidence: 'observed', evidence: ['E9'] }] }, /E9.*not recorded/],
    [{ findings: [{ claim: 'x', confidence: 'certain', evidence: ['E1'] }] }, /confidence/],
    [{ findings: [{ claim: 'never phones home', absence: true, confidence: 'derived', evidence: ['E1'] }] }, /absence.*complete/],
    [{ findings: [{ claim: 'it sends 3 requests', runtime: true, confidence: 'observed', evidence: ['E1'] }] }, /runtime/],
    [{ findings: [{ claim: 'x', confidence: 'derived', evidence: ['E1'], against: ['E2'] }] }, /contradict/],
    [{ unknowns: [{ question: 'why?' }] }, /settle/],
    [{ target: { name: 'demo', sha256: 'a'.repeat(64), purpose: 'p' } }, /authority/],
    [{ evidence: [{ id: 'E1', source: 'runtime', where: 'w', what: 'w', how: 'h', coverage: 'partial' }] }, /may_run/],
    [{ evidence: [...book().evidence, book().evidence[0]] }, /E1.*twice/],
  ];
  for (const [over, message] of bad) {
    const r = check(book(over));
    assert.strictEqual(r.status, 1, JSON.stringify(over));
    assert.match(r.stdout, message);
  }
  assert.strictEqual(check(book({ findings: [{ claim: 'no net import', absence: true, confidence: 'derived', evidence: ['E2'] }] })).status, 0);
});

test('casebook notices the file on disk is not the one that was studied', () => {
  const file = put(tmp(), 'demo', 'other bytes');
  const r = check(book(), '--target', file);
  assert.strictEqual(r.status, 1);
  assert.match(r.stdout, /sha256/);
  assert.strictEqual(run(CASEBOOK, ['check', put(tmp(), 'b.json', '{nope')]).status, 2);
});

const statuses = (r) => Object.fromEntries(json(r).checks.map((c) => [c.id, c.status]));

test('exposure finds embedded sources, credentials and developer files inside an ASAR, without printing the credential', () => {
  const dir = tmp();
  put(dir, 'resources/app.asar', asar({
    'dist/main.js': `const k="${KEY}"`, 'dist/main.js.map': JSON.stringify({ version: 3, sources: ['a.ts'], sourcesContent: ['let secret'], mappings: '' }), '.env': 'A=1',
  }));
  const r = run(EXPOSURE, [dir, '--json', '--fail-on', 'high']);
  assert.strictEqual(r.status, 1, r.stderr);
  const s = statuses(r);
  assert.deepStrictEqual([s['source-map-sources'], s.credentials, s['developer-files']], ['exposed', 'exposed', 'exposed']);
  assert.ok(!r.stdout.includes(KEY) && !r.stdout.includes(KEY.slice(0, 14)));
  assert.match(r.stdout, /app\.asar!\/dist\/main\.js/);
});

test('exposure reads zip packages and tells a map without sources from one with them', () => {
  const map = JSON.stringify({ version: 3, sources: ['a.ts'], sourcesContent: [null], mappings: '' });
  for (const deflate of [true, false]) {
    const s = statuses(run(EXPOSURE, [put(tmp(), 'app.zip', zip({ 'a.js.map': map }, { deflate })), '--json']));
    assert.deepStrictEqual([s['source-map-sources'], s['source-maps']], ['not-found', 'exposed']);
  }
});

test('exposure reads Electron fuses, build paths and debug files', () => {
  const dir = tmp();
  const wire = Buffer.from('dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX\x01\x08' + '10110010', 'latin1');
  put(dir, 'App', elf(Buffer.concat([wire, Buffer.from('\0/Users/someone/work/app/main.go\0')])));
  put(dir, 'App.pdb', 'x');
  const r = run(EXPOSURE, [dir, '--json']);
  assert.strictEqual(r.status, 0);
  const s = statuses(r);
  assert.deepStrictEqual([s['electron-run-as-node'], s['electron-node-options'], s['electron-inspect'], s['electron-asar-integrity'], s['electron-only-asar']], ['exposed', 'exposed', 'exposed', 'exposed', 'exposed']);
  assert.deepStrictEqual([s['build-paths'], s['debug-files']], ['exposed', 'exposed']);
  assert.ok(!r.stdout.includes('someone'), 'the user name is not repeated');
});

test('exposure says unknown, not clean, when something could not be read', () => {
  const broken = zip({ 'a.js': 'x'.repeat(200) }); broken[34] ^= 0xff; broken[35] ^= 0xff;
  const r = json(run(EXPOSURE, [put(tmp(), 'app.zip', broken), '--json']));
  assert.strictEqual(r.checks.find((c) => c.id === 'credentials').status, 'unknown');
  assert.ok(r.coverage.unread.length);
  const empty = tmp();
  assert.strictEqual(run(EXPOSURE, [empty]).status, 2);
  assert.strictEqual(run(EXPOSURE, [empty, '--fail-on', 'severe']).status, 2);
});

test('exposure finds a credential that straddles two read blocks', () => {
  const file = put(tmp(), 'big.txt', Buffer.concat([Buffer.alloc(4 * 1024 * 1024 - 10, 0x20), Buffer.from(KEY)]));
  assert.strictEqual(statuses(run(EXPOSURE, [file, '--json'])).credentials, 'exposed');
});

function parityFixture() {
  const dir = tmp();
  put(dir, 'orig.js', "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const n=Number(process.argv[2]);if(Number.isNaN(n)){console.error('bad');process.exit(3)}console.log(n*2+s)})");
  put(dir, 'cases.json', JSON.stringify([{ name: 'two', args: ['2'] }, { name: 'stdin', args: ['1'], stdin: 'x' }, { name: 'bad', args: ['q'] }]));
  return dir;
}
const parity = (dir, ...a) => run(PARITY, a, dir);

test('parity records the original once, then passes a faithful rebuild', () => {
  const dir = parityFixture();
  assert.strictEqual(parity(dir, 'record', 'cases.json', 'golden.json', '--', process.execPath, 'orig.js').status, 0);
  const r = parity(dir, 'check', 'golden.json', '--', process.execPath, 'orig.js');
  assert.strictEqual(r.status, 0, r.stdout);
  assert.match(r.stdout, /3\/3/);
});

test('parity names each case that differs in output or exit code', () => {
  const dir = parityFixture();
  parity(dir, 'record', 'cases.json', 'golden.json', '--', process.execPath, 'orig.js');
  put(dir, 'new.js', "const n=Number(process.argv[2]);console.log(n===2?4:n*2)");
  const r = parity(dir, 'check', 'golden.json', '--', process.execPath, 'new.js');
  assert.strictEqual(r.status, 1);
  assert.match(r.stdout, /1\/3/);
  assert.match(r.stdout, /DIFF stdin.*stdout/);
  assert.match(r.stdout, /DIFF bad.*exit/);
});

test('parity refuses to record a case whose output changes between runs, or that times out', () => {
  const dir = parityFixture();
  put(dir, 'rand.js', 'console.log(process.hrtime.bigint().toString())');
  let r = parity(dir, 'record', 'cases.json', 'g.json', '--', process.execPath, 'rand.js');
  assert.strictEqual(r.status, 1);
  assert.match(r.stdout, /not repeatable/);
  assert.ok(!fs.existsSync(path.join(dir, 'g.json')));
  put(dir, 'hang.js', 'setInterval(()=>{},1000)');
  r = parity(dir, 'record', 'cases.json', 'g.json', '--timeout', '1', '--', process.execPath, 'hang.js');
  assert.match(r.stdout, /timed out/);
  assert.strictEqual(parity(dir, 'check', 'none.json', '--', 'x').status, 2);
  assert.strictEqual(parity(dir, 'record', 'cases.json', 'g.json', '--', 'no-such-program-here').status, 2);
});

test('exposure reports inline maps and linker maps, and does not pass over a damaged map', () => {
  const dir = tmp();
  put(dir, 'a.js', `x()\n//# sourceMappingURL=data:application/json;base64,${Buffer.from('{}').toString('base64')}`);
  put(dir, 'app.map', ' Address  Size  Symbol\n 0x1000 0x20 main\n');
  put(dir, 'b.js.map', '{"version":3,"sources":[');
  const r = json(run(EXPOSURE, [dir, '--json']));
  const of = (id) => r.checks.find((c) => c.id === id);
  assert.deepStrictEqual(of('source-maps').found.map((f) => f.where), ['a.js']);
  assert.deepStrictEqual(of('debug-files').found.map((f) => f.where), ['app.map']);
  assert.deepStrictEqual(r.coverage.unread.map((u) => u.where), ['b.js.map']);
  assert.strictEqual(of('source-map-sources').status, 'unknown');
});

test('exposure treats a folder it may not open as unread', { skip: process.platform === 'win32' || process.getuid() === 0 }, () => {
  const dir = tmp();
  put(dir, 'ok.txt', 'x'); put(dir, 'locked/a.txt', 'x');
  fs.chmodSync(path.join(dir, 'locked'), 0);
  try { assert.strictEqual(statuses(run(EXPOSURE, [dir, '--json'])).credentials, 'unknown'); } finally { fs.chmodSync(path.join(dir, 'locked'), 0o700); }
});

test('exposure needs key material after a PEM header, not just the header a parser compares with', () => {
  const head = `-----BEGIN ${'PRIVATE'} KEY-----`, status = (text) => statuses(run(EXPOSURE, [put(tmp(), 'a.js', text), '--json'])).credentials;
  assert.strictEqual(status(`if (s.startsWith("${head}")) parse(s)`), 'not-found');
  assert.strictEqual(status('connect("postgres://user:password@localhost/db")'), 'not-found');
  for (const gap of ['\n', '\\n', '\r\n', '\nProc-Type: 4,ENCRYPTED\nDEK-Info: AES-256-CBC,00\n\n']) assert.strictEqual(status(`${head}${gap}${'Ab1+'.repeat(16)}`), 'exposed', JSON.stringify(gap));
  assert.strictEqual(status(`if (s.startsWith("${head}")) x()\n${head}\n${'Ab1+'.repeat(16)}`), 'exposed', 'a header constant does not hide a real key after it');
});

test('triage does not call plain Node.js a single-file app', () => {
  const fuse = 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2:';
  const hints = (state) => json(run(TRIAGE, [put(tmp(), 'node', elf(Buffer.from(`NODE_SEA_BLOB\0${fuse}${state}`))), '--json'])).hints.join();
  assert.doesNotMatch(hints('0'), /single-executable/);
  assert.match(hints('1'), /single-executable/);
});

const auditOf = (name, data) => json(run(EXPOSURE, [put(tmp(), name, data), '--json']));
const statusOf = (r, id) => r.checks.find((c) => c.id === id).status;
const noise = (n) => { const b = Buffer.alloc(n); for (let i = 0, x = 7; i < n; i++) { x = (Math.imul(x, 1103515245) + 12345) >>> 0; b[i] = x >>> 23; } return b; };

test('exposure finds a key glued to its neighbours inside a compiled program', () => {
  for (const key of [KEY, `AKIA${'Q7'.repeat(8)}`, `sk-proj-${'aB3'.repeat(12)}`]) assert.strictEqual(statusOf(auditOf('app', elf(Buffer.from(`is closed${key}37252902`))), 'credentials'), 'exposed', key.slice(0, 7));
  assert.strictEqual(statusOf(auditOf('app', elf(Buffer.from('xdisk-scheduler-name-that-is-long-enough-to-match'))), 'credentials'), 'not-found');
});

test('exposure marks files it cannot open as unread instead of clean', () => {
  const dmg = Buffer.concat([noise(4096), Buffer.alloc(512)]); dmg.write('koly', 4096, 'latin1');
  const tar = Buffer.alloc(1024); tar.write('.env', 0, 'latin1'); tar.write('ustar', 257, 'latin1');
  const files = {
    'a.dmg': dmg, 'a.msi': Buffer.concat([Buffer.from('d0cf11e0a1b11ae1', 'hex'), Buffer.alloc(600)]), 'a.tar': tar, 'main.js.br': noise(300), 'blob.bin': noise(8192),
    'setup.exe': Buffer.concat([elf(), zip({ '.env': 'A=1' })]), 'packed': elf(noise(2 * 1024 * 1024)),
  };
  for (const [name, data] of Object.entries(files)) {
    const r = auditOf(name, data);
    assert.strictEqual(statusOf(r, 'credentials'), 'unknown', name);
    assert.strictEqual(r.coverage.unread.length, 1, name);
  }
  const png = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), noise(8192)]);
  assert.strictEqual(statusOf(auditOf('logo.png', png), 'credentials'), 'not-found', 'a picture is not an unopened package');
});

test('exposure survives hostile names, patterns and overlapping zip bombs', () => {
  const slow = run(EXPOSURE, [put(tmp(), 'a.txt', `redis://${'<'.repeat(200000)}:abc@`), '--json']);
  assert.strictEqual(slow.status, 0);
  const dir = tmp(), long = 'd'.repeat(500000), many = {};
  for (let i = 0; i < 3000; i++) many[`${i}.pdb`] = '';
  const files = { files: { [long]: { files: Object.fromEntries(Object.keys(many).map((k) => [k, { size: 0, offset: '0' }])) } } };
  const h = Buffer.from(JSON.stringify(files)), head = Buffer.alloc(16);
  head.writeUInt32LE(4, 0); head.writeUInt32LE(h.length + 8, 4); head.writeUInt32LE(h.length + 4, 8); head.writeUInt32LE(h.length, 12);
  put(dir, 'bad.asar', Buffer.concat([head, h])); put(dir, 'z.txt', KEY);
  const r = json(run(EXPOSURE, [dir, '--json']));
  assert.strictEqual(statusOf(r, 'credentials'), 'exposed', 'the other files are still audited');
  assert.strictEqual(r.coverage.unread.length, 1);
  const { audit } = require(EXPOSURE);
  const bomb = audit(put(tmp(), 'b.zip', zip({ a: 'x'.repeat(600), b: 'x'.repeat(600), c: 'x'.repeat(600) })), { budget: 1000 });
  assert.match(bomb.coverage.unread[0].why, /unpacked more than/);
  assert.strictEqual(statusOf(bomb, 'credentials'), 'unknown');
});

test('exposure keeps counting findings past the number it lists', () => {
  const members = {};
  for (let i = 0; i < 80; i++) members[`${i}.pdb`] = 'x';
  const c = auditOf('a.zip', zip(members)).checks.find((x) => x.id === 'debug-files');
  assert.deepStrictEqual([c.count, c.found.length], [80, 50]);
});

test('exposure accounts for every package member', () => {
  let nested = zip({ '.env': 'A=1' });
  for (let i = 0; i < 5; i++) nested = zip({ 'META-INF/MANIFEST.MF': 'x', 'in.jar': nested }, { deflate: false });
  assert.strictEqual(statusOf(auditOf('deep.jar', nested), 'developer-files'), 'unknown');
  const lying = zip({ 'a.txt': 'x', '.env': 'A=1' }); lying.writeUInt16LE(1, lying.length - 12); lying.writeUInt16LE(1, lying.length - 14);
  assert.strictEqual(statusOf(auditOf('lying.zip', lying), 'developer-files'), 'unknown');
  assert.strictEqual(statusOf(auditOf('a.js.map', JSON.stringify({ version: 3, sources: ['a'], sourcesContent: ['\ufffd x'], mappings: '' })), 'source-map-sources'), 'exposed');
  const h = Buffer.from(JSON.stringify({ files: { '.env': { size: 3, unpacked: true } } })), head = Buffer.alloc(16);
  head.writeUInt32LE(4, 0); head.writeUInt32LE(h.length + 8, 4); head.writeUInt32LE(h.length + 4, 8); head.writeUInt32LE(h.length, 12);
  const dir = tmp(), file = put(dir, 'app.asar', Buffer.concat([head, h]));
  assert.strictEqual(statusOf(json(run(EXPOSURE, [file, '--json'])), 'developer-files'), 'unknown');
  put(dir, 'app.asar.unpacked/.env', 'A=1');
  const whole = json(run(EXPOSURE, [dir, '--json']));
  assert.deepStrictEqual([statusOf(whole, 'developer-files'), whole.coverage.unread.length], ['exposed', 0]);
});

test('exposure knows the common secret file names and leaves templates alone', () => {
  for (const [name, want] of [['.env.production.local', 'exposed'], ['cert.PFX', 'exposed'], ['.env.example', 'not-found']]) assert.strictEqual(statusOf(auditOf(name, 'x'), 'developer-files'), want, name);
});

test('exposure checks build paths in WebAssembly, and says when the check does not apply', () => {
  assert.strictEqual(statusOf(auditOf('a.wasm', Buffer.from('\0asm\x01\0\0\0/Users/jane/secret/a.rs\0', 'latin1')), 'build-paths'), 'exposed');
  assert.strictEqual(statusOf(auditOf('a.txt', '/Users/jane/secret/a.rs'), 'build-paths'), 'not-applicable');
});

test('exposure reads a fuse wire that crosses two blocks', () => {
  const wire = Buffer.from('dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX\x01\x0810110010', 'latin1');
  assert.strictEqual(statusOf(auditOf('App', elf(Buffer.concat([Buffer.alloc(4 * 1024 * 1024 - 64 - 36), wire, Buffer.alloc(64)]))), 'electron-only-asar'), 'exposed');
});

test('names from the target cannot forge output lines or terminal codes', () => {
  const file = put(tmp(), 'a.zip', zip({ 'x\nFORGED LINE\n\x1b[2J/.env': 'A=1' }));
  for (const script of [TRIAGE, EXPOSURE]) {
    const out = run(script, [file]).stdout;
    assert.ok(!out.includes('\x1b') && !/^FORGED LINE$/m.test(out), script);
    assert.match(out, /\\x0a/);
  }
});

test('casebook refuses wrong shapes and unlabelled negative claims', () => {
  const bad = [
    [{ findings: [{ claim: 'x', confidence: 'derived', evidence: ['E1'], against: 'E2' }] }, /against must be a list/],
    [{ findings: { claim: 'x' } }, /findings must be a list/], [{ unknowns: 'none' }, /unknowns must be a list/],
    [{ findings: [{ claim: 'It never contacts a server', confidence: 'observed', evidence: ['E1'] }] }, /absence/],
  ];
  for (const [over, message] of bad) { const r = check(book(over)); assert.strictEqual(r.status, 1, JSON.stringify(over)); assert.match(r.stdout, message); }
  assert.strictEqual(check(book({ findings: [{ claim: 'The header is not aligned', absence: false, confidence: 'derived', evidence: ['E1'] }] })).status, 0);
});

test('parity refuses an original that never ran, and does not store how to run it', () => {
  const dir = parityFixture();
  const r = parity(dir, 'record', 'cases.json', 'g.json', '--', process.execPath, 'typo.js');
  assert.strictEqual(r.status, 1);
  assert.match(r.stdout, /every case failed without output/);
  assert.ok(!fs.existsSync(path.join(dir, 'g.json')));
  parity(dir, 'record', 'cases.json', 'g.json', '--', process.execPath, 'orig.js');
  assert.ok(!fs.readFileSync(path.join(dir, 'g.json'), 'utf8').includes('orig.js'));
});

test('parity notices errors that appear or vanish, and copes with input nobody reads', () => {
  const dir = tmp();
  put(dir, 'cases.json', JSON.stringify([{ name: 'big', stdin: 'x'.repeat(5e6) }]));
  put(dir, 'a.js', 'console.log(1)'); put(dir, 'b.js', 'console.log(1);console.error("warning")');
  const recorded = parity(dir, 'record', 'cases.json', 'g.json', '--', process.execPath, 'a.js');
  assert.strictEqual(recorded.status, 0, recorded.stderr);
  assert.strictEqual(parity(dir, 'check', 'g.json', '--', process.execPath, 'a.js').status, 0);
  assert.match(parity(dir, 'check', 'g.json', '--', process.execPath, 'b.js').stdout, /DIFF big.*stderr/);
});

test('exposure reads an app whose file index is larger than 16 MB', () => {
  const files = {};
  for (let i = 0; i < 30000; i++) files[`${i}.txt`] = { size: 0, offset: '0', integrity: 'f'.repeat(560) };
  files['.env'] = { size: 0, offset: '0' };
  const h = Buffer.from(JSON.stringify({ files })), head = Buffer.alloc(16);
  assert.ok(h.length > 17 * 1024 * 1024);
  head.writeUInt32LE(4, 0); head.writeUInt32LE(h.length + 8, 4); head.writeUInt32LE(h.length + 4, 8); head.writeUInt32LE(h.length, 12);
  assert.strictEqual(statusOf(auditOf('app.asar', Buffer.concat([head, h])), 'developer-files'), 'exposed');
});

test('exposure does not call ordinary media unreadable', () => {
  for (const magic of ['1a45dfa3', '00000100', 'fffb90', 'fff3e4']) {
    assert.strictEqual(auditOf('m', Buffer.concat([Buffer.from(magic, 'hex'), noise(8192)])).coverage.unread_count, 0, magic);
  }
});
