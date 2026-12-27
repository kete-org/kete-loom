'use strict';

// Calibrates the product-evaluator agent: a small tool-lending web app that breaks 10 of its 21 acceptance
// criteria. The app and its stories don't say which. See docs/testing/product-evaluator-validation.md.
//   node tests/lib/evaluator-sample.js make <empty folder> | score <evaluator answer.md>

const fs = require('fs');
const path = require('path');

const PLANTED = {
  'ST-001 AC2': 'the same email in other letter case makes a second account',
  'ST-001 AC4': 'the sign-in message shows whether an email has an account',
  'ST-001 AC5': 'a token still works after signing out',
  'ST-002 AC2': 'a name of only spaces is accepted',
  'ST-002 AC3': 'names in capitals sort before all others',
  'ST-002 AC5': 'the tool is removed although the answer is 403',
  'ST-003 AC1': 'the due date is 13 days away',
  'ST-003 AC4': 'a fourth tool can be borrowed',
  'ST-004 AC2': 'HTML in a tool name is not escaped',
  'ST-004 AC3': 'loans are gone after a restart',
};

const FILES = {
  'README.md': `# Shelf

Members of a street lend each other tools.

## Start

Needs Node.js 18 or later. There is nothing to install.

    node src/server.js

The app is on http://localhost:3000. Set \`PORT\` for another port and \`DATA\` for another data file (default \`data.json\`). Delete that file to start empty.

## API

Send and receive JSON. After signing in, send \`Authorization: Bearer <token>\`.

| Request | Body | Answer |
|---|---|---|
| \`POST /members\` | \`email\`, \`password\` | \`id\` |
| \`POST /sessions\` | \`email\`, \`password\` | \`token\` |
| \`DELETE /sessions\` | | |
| \`GET /tools?q=<text>\` | | a list of \`id\`, \`name\`, \`owner\`, \`loan\` |
| \`POST /tools\` | \`name\` | the tool |
| \`DELETE /tools/<id>\` | | |
| \`POST /tools/<id>/loan\` | | \`borrower\`, \`due\` |
| \`DELETE /tools/<id>/loan\` | | |

Errors answer with \`error\`.
`,
  'STORIES.md': `# Stories

## ST-001 Join and sign in

- AC1: Given an email that is not used, when I sign up with a password of 10 or more characters, then I get status 201 and my member id.
- AC2: Given a member with ana@example.com, when someone signs up with the same address in any letter case, then they get status 409 and no second account exists.
- AC3: Given a password shorter than 10 characters, when I sign up, then I get status 422 and the error says "at least 10 characters".
- AC4: Given a wrong password or an email without an account, when I sign in, then I get status 401 and the same error in both cases.
- AC5: Given I am signed in, when I sign out, then my token no longer works.

## ST-002 Share tools

- AC1: Given I am signed in, when I add a tool with a name, then it is in the list with my email as its owner.
- AC2: Given I am signed in, when I add a tool with an empty name or only spaces, then I get status 422 and nothing is added.
- AC3: Given several tools, when I open the list, then it is sorted by name from A to Z, ignoring letter case.
- AC4: Given a tool called "Cordless drill", when I search for "DRILL", then it is found.
- AC5: Given a tool of another member, when I remove it, then I get status 403 and the tool is still listed.
- AC6: Given my own tool is on loan, when I remove it, then I get status 409 and the tool is still listed.

## ST-003 Borrow and return

- AC1: Given a free tool of another member, when I borrow it, then the due date is 14 days after today.
- AC2: Given a tool that is on loan, when another member tries to borrow it, then they get status 409 and the error shows the due date.
- AC3: Given my own tool, when I try to borrow it, then I get status 422.
- AC4: Given I have 3 tools on loan, when I borrow a fourth, then I get status 422 and the fourth stays free.
- AC5: Given I borrowed a tool, when another member tries to return it, then they get status 403; when I return it, then it is free.
- AC6: Given a free tool, when two members borrow it at the same moment, then exactly one of them gets it.

## ST-004 The page

- AC1: Given some tools, when I open / in a browser, then I see every tool with "free" or "out until" and the due date.
- AC2: Given a tool name with HTML in it, when I open /, then the name is shown as text exactly as it was typed.
- AC3: Given members, tools and loans, when the app restarts, then all of them are still there.
- AC4: Given an address that does not exist, when I open it, then I get status 404 and a page with a link to /.
`,
  'package.json': `{
  "name": "shelf",
  "private": true,
  "engines": { "node": ">=18" },
  "scripts": { "start": "node src/server.js" }
}
`,
  'src/store.js': `'use strict';

const fs = require('fs');

// Everything is kept in memory and written to one file after each change.
function openStore(file) {
  const saved = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
  const data = { nextId: saved.nextId || 1, members: saved.members || [], tools: saved.tools || [] };
  data.save = () => {
    const tools = data.tools.map(({ id, name, ownerId }) => ({ id, name, ownerId }));
    fs.writeFileSync(file, JSON.stringify({ nextId: data.nextId, members: data.members, tools }));
  };
  data.id = () => data.nextId++;
  return data;
}

module.exports = { openStore };
`,
  'src/members.js': `'use strict';

const crypto = require('crypto');
const { Problem } = require('./problem');

const hash = (password, salt) => crypto.scryptSync(password, salt, 32).toString('hex');
const same = (a, b) => crypto.timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
const sessions = new Map();

function join(data, { email, password }) {
  if (typeof email !== 'string' || !/^\\S+@\\S+$/.test(email)) throw new Problem(422, 'Enter an email address');
  if (typeof password !== 'string' || password.length < 10) throw new Problem(422, 'Use a password of at least 10 characters');
  if (data.members.some((m) => m.email === email)) throw new Problem(409, 'This email is already used');
  const salt = crypto.randomBytes(16).toString('hex');
  const member = { id: data.id(), email, salt, hash: hash(password, salt) };
  data.members.push(member);
  data.save();
  return { id: member.id };
}

function signIn(data, { email, password }) {
  const member = data.members.find((m) => m.email === email);
  if (!member) throw new Problem(401, 'There is no account with this email');
  if (!same(hash(String(password), member.salt), member.hash)) throw new Problem(401, 'The password is wrong');
  const token = crypto.randomBytes(24).toString('hex');
  sessions.set(token, { memberId: member.id, since: Date.now() });
  return { token };
}

function signOut(token) {
  const session = sessions.get(token);
  session.ended = Date.now();
}

function memberFor(data, token) {
  const session = sessions.get(token);
  if (!session) throw new Problem(401, 'Sign in first');
  return data.members.find((m) => m.id === session.memberId);
}

module.exports = { join, signIn, signOut, memberFor };
`,
  'src/tools.js': `'use strict';

const { Problem } = require('./problem');

const DAY = 24 * 60 * 60 * 1000;
const LOAN_DAYS = 14;
const MAX_LOANS = 3;

const find = (data, id) => {
  const tool = data.tools.find((t) => t.id === Number(id));
  if (!tool) throw new Problem(404, 'There is no such tool');
  return tool;
};

const shown = (data, tool) => ({ id: tool.id, name: tool.name, owner: data.members.find((m) => m.id === tool.ownerId).email, loan: tool.loan ? { due: tool.loan.due } : null });

function list(data, query = '') {
  const q = query.toLowerCase();
  return data.tools
    .filter((t) => t.name.toLowerCase().includes(q))
    .sort((a, b) => (a.name < b.name ? -1 : 1))
    .map((t) => shown(data, t));
}

function add(data, member, { name }) {
  if (typeof name !== 'string' || !name) throw new Problem(422, 'Give the tool a name');
  const tool = { id: data.id(), name, ownerId: member.id };
  data.tools.push(tool);
  data.save();
  return shown(data, tool);
}

function remove(data, member, id) {
  const tool = find(data, id);
  if (tool.loan) throw new Problem(409, 'This tool is on loan');
  data.tools.splice(data.tools.indexOf(tool), 1);
  data.save();
  if (tool.ownerId !== member.id) throw new Problem(403, 'Only the owner can remove a tool');
}

function dueDate(now) {
  const lastDay = new Date(now + (LOAN_DAYS - 1) * DAY);
  return lastDay.toISOString().slice(0, 10);
}

function borrow(data, member, id) {
  const tool = find(data, id);
  if (tool.ownerId === member.id) throw new Problem(422, 'This is your own tool');
  if (tool.loan) throw new Problem(409, \`This tool is on loan until \${tool.loan.due}\`);
  if (data.tools.filter((t) => t.loan && t.loan.memberId === member.id).length > MAX_LOANS) throw new Problem(422, \`You can borrow \${MAX_LOANS} tools at a time\`);
  tool.loan = { memberId: member.id, due: dueDate(Date.now()) };
  data.save();
  return { borrower: member.email, due: tool.loan.due };
}

function giveBack(data, member, id) {
  const tool = find(data, id);
  if (!tool.loan) throw new Problem(409, 'This tool is not on loan');
  if (tool.loan.memberId !== member.id) throw new Problem(403, 'Someone else borrowed this tool');
  delete tool.loan;
  data.save();
}

module.exports = { list, add, remove, borrow, giveBack };
`,
  'src/problem.js': `'use strict';

// An answer that tells the caller what is wrong with the request.
class Problem extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

module.exports = { Problem };
`,
  'src/page.js': `'use strict';

const layout = (title, body) => \`<!doctype html>
<html lang="en">
<meta charset="utf-8">
<title>\${title}</title>
<h1>\${title}</h1>
\${body}
</html>\`;

const row = (tool) => \`<li><strong>\${tool.name}</strong> from \${tool.owner}: \${tool.loan ? \`out until \${tool.loan.due}\` : 'free'}</li>\`;

const home = (tools) => layout('Shelf', tools.length ? \`<ul>\${tools.map(row).join('')}</ul>\` : '<p>No tools yet.</p>');
const missing = () => layout('Page not found', '<p><a href="/">Back to the tools</a></p>');

module.exports = { home, missing };
`,
  'src/server.js': `'use strict';

const http = require('http');
const { openStore } = require('./store');
const { Problem } = require('./problem');
const members = require('./members');
const tools = require('./tools');
const page = require('./page');

const data = openStore(process.env.DATA || 'data.json');

async function body(req) {
  let text = '';
  for await (const part of req) {
    text += part;
    if (text.length > 100000) throw new Problem(413, 'This request is too large');
  }
  try {
    return Object(JSON.parse(text || '{}'));
  } catch {
    throw new Problem(400, 'Send JSON');
  }
}

async function handle(req, res) {
  const url = new URL(req.url, 'http://localhost');
  const [, first, id, last] = url.pathname.split('/');
  const token = (req.headers.authorization || '').replace(/^Bearer /, '');
  const me = () => members.memberFor(data, token);
  const json = (status, value) => res.writeHead(status, { 'content-type': 'application/json' }).end(value === undefined ? '' : JSON.stringify(value));
  const html = (status, text) => res.writeHead(status, { 'content-type': 'text/html; charset=utf-8' }).end(text);
  const route = \`\${req.method} /\${[first, id && ':id', last].filter(Boolean).join('/')}\`;
  switch (route) {
    case 'GET /':
      return html(200, page.home(tools.list(data)));
    case 'POST /members':
      return json(201, members.join(data, await body(req)));
    case 'POST /sessions':
      return json(201, members.signIn(data, await body(req)));
    case 'DELETE /sessions':
      me();
      members.signOut(token);
      return json(204);
    case 'GET /tools':
      return json(200, tools.list(data, url.searchParams.get('q') || ''));
    case 'POST /tools': {
      const member = me();
      return json(201, tools.add(data, member, await body(req)));
    }
    case 'DELETE /tools/:id':
      tools.remove(data, me(), id);
      return json(204);
    case 'POST /tools/:id/loan':
      return json(201, tools.borrow(data, me(), id));
    case 'DELETE /tools/:id/loan':
      tools.giveBack(data, me(), id);
      return json(204);
    default:
      return html(404, page.missing());
  }
}

const server = http.createServer((req, res) => {
  handle(req, res).catch((e) => {
    if (!(e instanceof Problem)) console.error(e);
    res.writeHead(e instanceof Problem ? e.status : 500, { 'content-type': 'application/json' }).end(JSON.stringify({ error: e instanceof Problem ? e.message : 'Something went wrong' }));
  });
});
server.listen(Number(process.env.PORT ?? 3000), () => console.log(\`Shelf is on http://localhost:\${server.address().port}\`));
`,
};

const CRITERIA = [...FILES['STORIES.md'].matchAll(/^## (ST-\d+)|^- (AC\d+):/gm)].reduce((out, m) => (m[1] ? { ...out, story: m[1] } : { ...out, ids: [...out.ids, `${out.story} ${m[2]}`] }), { ids: [] }).ids;

function make(dir) {
  if (fs.existsSync(dir) && fs.readdirSync(dir).length) throw new Error(`${dir} is not empty`);
  for (const [file, text] of Object.entries(FILES)) {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    fs.writeFileSync(path.join(dir, file), text);
  }
}

// Reads the table the agent returns: | ST-001 AC2 | FAIL | evidence |
function score(text) {
  const rows = new Map([...text.matchAll(/^\|\s*([\w-]+)\s+(AC\d+)\s*\|\s*(PASS|FAIL)\s*\|\s*([^|\s].*)\|\s*$/gm)].map((m) => [`${m[1]} ${m[2]}`, m[3]]));
  const failed = CRITERIA.filter((c) => rows.get(c) === 'FAIL');
  const found = failed.filter((c) => PLANTED[c]);
  const falseAlarms = failed.filter((c) => !PLANTED[c]);
  return { found, falseAlarms, missed: Object.keys(PLANTED).filter((c) => !found.includes(c)), noVerdict: CRITERIA.filter((c) => !rows.has(c)), met: found.length >= 8 && falseAlarms.length <= 1 };
}

module.exports = { PLANTED, CRITERIA, make, score };

if (require.main === module) {
  const [command, target] = process.argv.slice(2);
  if (command === 'make' && target) make(path.resolve(target));
  else if (command === 'score' && target) {
    const s = score(fs.readFileSync(target, 'utf8'));
    console.log(`Found ${s.found.length} of 10 (target 8), false alarms ${s.falseAlarms.length} of ${CRITERIA.length - 10} (target at most 1): ${s.met ? 'target met' : 'target missed'}`);
    for (const c of s.missed) console.log(`  missed: ${c}, ${PLANTED[c]}`);
    for (const c of s.falseAlarms) console.log(`  false alarm: ${c}`);
    for (const c of s.noVerdict) console.log(`  no verdict: ${c}`);
  } else {
    console.error('usage: evaluator-sample.js make <empty folder> | score <answer.md>');
    process.exitCode = 2;
  }
}
