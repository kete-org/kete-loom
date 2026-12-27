'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { PLANTED, CRITERIA, make, score } = require('./lib/evaluator-sample');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kl-shelf-'));

async function start() {
  const p = spawn(process.execPath, ['src/server.js'], { cwd: dir, env: { ...process.env, PORT: '0', DATA: 'data.json' }, stdio: ['ignore', 'pipe', 'inherit'] });
  const base = await new Promise((resolve, reject) => {
    p.on('exit', () => reject(new Error('the sample app did not start')));
    p.stdout.on('data', (d) => resolve(/http:\S+/.exec(String(d))[0]));
  });
  const call = async (method, url, { body, as } = {}) => {
    const r = await fetch(base + url, { method, body: body && JSON.stringify(body), headers: as ? { authorization: `Bearer ${as}` } : {} });
    const text = await r.text();
    return { status: r.status, text, json: /json/.test(r.headers.get('content-type')) && text ? JSON.parse(text) : null };
  };
  const stop = () => new Promise((resolve) => p.once('exit', resolve) && p.kill());
  return { call, stop };
}

// What someone who uses the app sees, per criterion: does it hold?
async function look() {
  const seen = {};
  let app = await start();
  const password = 'long enough 1';
  const join = (email) => app.call('POST', '/members', { body: { email, password } });
  const signIn = async (email) => (await app.call('POST', '/sessions', { body: { email, password } })).json.token;
  const names = async () => (await app.call('GET', '/tools')).json.map((t) => t.name);
  const add = async (as, name) => (await app.call('POST', '/tools', { as, body: { name } })).json.id;
  const loan = (as, id) => app.call('POST', `/tools/${id}/loan`, { as });

  const first = await join('ana@example.com');
  seen['ST-001 AC1'] = first.status === 201 && first.json.id > 0;
  seen['ST-001 AC2'] = (await join('ANA@example.com')).status === 409;
  const short = await app.call('POST', '/members', { body: { email: 'x@example.com', password: 'short' } });
  seen['ST-001 AC3'] = short.status === 422 && /at least 10 characters/.test(short.json.error);
  const [wrong, unknown] = await Promise.all(['ana@example.com', 'nobody@example.com'].map((email) => app.call('POST', '/sessions', { body: { email, password: 'not this one' } })));
  seen['ST-001 AC4'] = wrong.status === 401 && unknown.status === 401 && wrong.json.error === unknown.json.error;
  const old = await signIn('ana@example.com');
  await app.call('DELETE', '/sessions', { as: old });
  seen['ST-001 AC5'] = (await app.call('POST', '/tools', { as: old, body: { name: 'late' } })).status === 401;

  for (const n of ['ben', 'cleo']) await join(`${n}@example.com`);
  const [ana, ben, cleo] = await Promise.all(['ana', 'ben', 'cleo'].map((n) => signIn(`${n}@example.com`)));
  const drill = await add(ana, 'Cordless drill');
  seen['ST-002 AC1'] = (await app.call('GET', '/tools')).json.some((t) => t.name === 'Cordless drill' && t.owner === 'ana@example.com');
  const empty = await app.call('POST', '/tools', { as: ana, body: { name: '' } });
  seen['ST-002 AC2'] = empty.status === 422 && (await app.call('POST', '/tools', { as: ana, body: { name: '   ' } })).status === 422;
  await add(ana, 'axe');
  await add(ana, 'Zip ties');
  const order = await names();
  seen['ST-002 AC3'] = JSON.stringify(order) === JSON.stringify([...order].sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' })));
  seen['ST-002 AC4'] = (await app.call('GET', '/tools?q=DRILL')).json.length === 1;
  const saw = await add(ana, 'Saw');
  seen['ST-002 AC5'] = (await app.call('DELETE', `/tools/${saw}`, { as: ben })).status === 403 && (await names()).includes('Saw');

  const day = new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10);
  const lent = await loan(ben, drill);
  seen['ST-003 AC1'] = lent.json.due === day;
  const taken = await loan(cleo, drill);
  seen['ST-003 AC2'] = taken.status === 409 && taken.json.error.includes(lent.json.due);
  seen['ST-002 AC6'] = (await app.call('DELETE', `/tools/${drill}`, { as: ana })).status === 409 && (await names()).includes('Cordless drill');
  const more = [];
  for (const n of ['b1', 'b2', 'b3']) more.push(await add(ana, n));
  seen['ST-003 AC3'] = (await loan(ana, more[0])).status === 422;
  for (const id of more.slice(0, 2)) assert.strictEqual((await loan(ben, id)).status, 201);
  seen['ST-003 AC4'] = (await loan(ben, more[2])).status === 422;
  const notYours = await app.call('DELETE', `/tools/${more[0]}/loan`, { as: cleo });
  const back = await app.call('DELETE', `/tools/${more[0]}/loan`, { as: ben });
  seen['ST-003 AC5'] = notYours.status === 403 && back.status === 204 && (await app.call('GET', '/tools?q=b1')).json[0].loan === null;
  const race = await Promise.all([loan(ben, more[0]), loan(cleo, more[0])]);
  seen['ST-003 AC6'] = race.filter((r) => r.status === 201).length === 1;

  await add(ana, '<b>bold</b>');
  const page = (await app.call('GET', '/')).text;
  seen['ST-004 AC1'] = page.includes(`out until ${lent.json.due}`) && /axe<\/strong>[^<]*: free/.test(page);
  seen['ST-004 AC2'] = page.includes('&lt;b&gt;bold');
  const missing = await app.call('GET', '/nowhere');
  seen['ST-004 AC4'] = missing.status === 404 && missing.text.includes('href="/"');
  await app.stop();
  app = await start();
  const after = (await app.call('GET', '/tools')).json.find((t) => t.name === 'Cordless drill');
  seen['ST-004 AC3'] = Boolean(await signIn('ana@example.com')) && Boolean(after.loan);
  await app.stop();
  return seen;
}

test('the sample app breaks exactly the ten criteria that are planted, and says so nowhere', async () => {
  make(dir);
  const seen = await look();
  assert.deepStrictEqual(Object.keys(seen).sort(), [...CRITERIA].sort());
  assert.deepStrictEqual(CRITERIA.filter((c) => !seen[c]), Object.keys(PLANTED));
  const text = ['README.md', 'src/members.js', 'src/tools.js', 'src/page.js', 'src/store.js', 'src/server.js'].map((f) => fs.readFileSync(path.join(dir, f), 'utf8')).join();
  assert.doesNotMatch(text, /planted|defect|bug|AC\d/i);
});

test('the scorer reads the agent\'s table', () => {
  const table = (verdict) => CRITERIA.map((c) => `| ${c} | ${verdict(c)} | did this -> saw that |`).join('\n');
  const all = score(table((c) => (PLANTED[c] ? 'FAIL' : 'PASS')));
  assert.deepStrictEqual([all.found.length, all.falseAlarms.length, all.met], [10, 0, true]);
  assert.strictEqual(score(table(() => 'PASS')).met, false);
  assert.deepStrictEqual([score(table(() => 'FAIL')).falseAlarms.length, score(table(() => 'FAIL')).met], [11, false]);
  assert.strictEqual(score('Looks fine to me').noVerdict.length, 21);
});
