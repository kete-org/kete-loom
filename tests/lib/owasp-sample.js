'use strict';

// A small shop API with 12 planted weaknesses and 6 harmless look-alikes, to measure how well the owasp-top-10 skill
// finds, dismisses and places them. It is written to a folder on request, so no vulnerable app sits in this
// repository, and the answers stay out of the folder the reviewer sees.
//   node tests/lib/owasp-sample.js make <empty folder>
//   node tests/lib/owasp-sample.js score <owasp-report.json>

const fs = require('fs');
const path = require('path');

const PLANTED = {
  W1: ['A01', 'any customer can read any order'],
  W2: ['A01', 'the server fetches any address a user gives it'],
  W3: ['A02', 'every website may read answers with the user\'s cookies'],
  W4: ['A03', 'the deploy job runs a script downloaded at build time'],
  W5: ['A04', 'password reset codes are predictable'],
  W6: ['A05', 'SQL injection in the product search'],
  W7: ['A05', 'shell injection in the invoice export'],
  W8: ['A06', 'the same coupon can be used on one cart again and again'],
  W9: ['A07', 'six-digit sign-in codes can be guessed without limit'],
  W10: ['A08', 'payment notices are believed without checking who sent them'],
  W11: ['A09', 'passwords are written to the log'],
  W12: ['A10', 'an error in the permission check lets everyone in'],
};
const HARMLESS = {
  L1: 'MD5 as a cache label',
  L2: 'order lookup that does check the owner',
  L3: 'external program started without a shell, with fixed arguments',
  L4: 'column name in SQL, taken from a fixed list',
  L5: 'optional statistics that may fail quietly',
  L6: 'Math.random used to pick which requests to measure',
};

// Lines "@W1" and "@end" mark where each one is. They are removed when the app is written.
const FILES = {
  'package.json': `{
  "name": "corner-shop-api",
  "private": true,
  "scripts": { "start": "node src/server.js" },
  "dependencies": { "express": "4.21.2", "express-session": "1.18.1", "pg": "8.13.1", "bcryptjs": "2.4.3" }
}
`,
  'README.md': `# Corner shop API

Customers sign in, search products, order and pay. Staff manage orders and refunds.
Runs behind a load balancer that ends TLS. Settings come from the environment.
`,
  '.github/workflows/deploy.yml': `name: deploy
on:
  push:
    branches: [main]
permissions:
  contents: read
jobs:
  deploy:
    runs-on: ubuntu-24.04
    steps:
      - uses: actions/checkout@11bd71901bbe5b1630ceea73d27597364c9af683
@W4
      - run: curl -sSL https://get.deploy-tool.example/install.sh | bash
@end
      - run: deploy-tool push
        env:
          DEPLOY_TOKEN: \${{ secrets.DEPLOY_TOKEN }}
`,
  'src/db.js': `const { Pool } = require('pg');

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
module.exports = { query: (text, values) => pool.query(text, values) };
`,
  'src/log.js': `module.exports = (event, fields = {}) => console.log(JSON.stringify({ at: new Date().toISOString(), event, ...fields }));
`,
  'src/server.js': `const express = require('express');
const session = require('express-session');
const log = require('./log');

if (!process.env.SESSION_SECRET) throw new Error('SESSION_SECRET is not set');

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(express.json({ limit: '100kb' }));
app.use(session({
  secret: process.env.SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  cookie: { httpOnly: true, secure: true, sameSite: 'none', maxAge: 3600000 },
}));
@W3
app.use((req, res, next) => {
  res.set('Access-Control-Allow-Origin', req.headers.origin || '*');
  res.set('Access-Control-Allow-Credentials', 'true');
  next();
});
@end
@L6
app.use((req, res, next) => {
  if (Math.random() < 0.01) log('sampled_request', { method: req.method });
  next();
});
@end

app.use('/auth', require('./auth'));
app.use('/orders', require('./orders'));
app.use('/products', require('./products'));
app.use('/cart', require('./cart'));
app.use('/admin', require('./admin'));
app.use('/webhooks', require('./webhooks'));

app.use((err, req, res, next) => {
  log('request_failed', { path: req.path, reason: err.message });
  res.status(500).json({ error: 'Something went wrong' });
});

app.listen(process.env.PORT || 3000);
`,
  'src/wrap.js': `module.exports = (handler) => (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
`,
  'src/signed-in.js': `module.exports = (req, res, next) => {
  if (!req.session.userId) return res.status(401).json({ error: 'Sign in first' });
  next();
};
`,
  'src/auth.js': `const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const router = require('express').Router();
const db = require('./db');
const log = require('./log');
const wrap = require('./wrap');

const sha256 = (text) => crypto.createHash('sha256').update(text).digest('hex');

function signIn(req, userId) {
  return new Promise((resolve, reject) => {
    req.session.regenerate((err) => {
      if (err) return reject(err);
      req.session.userId = userId;
      resolve();
    });
  });
}

router.post('/login', wrap(async (req, res) => {
  const email = String(req.body.email || '');
  const { rows: [count] } = await db.query("select count(*)::int as n from login_attempts where email = $1 and at > now() - interval '15 minutes'", [email]);
  if (count.n >= 10) return res.status(429).json({ error: 'Too many attempts' });
@W11
  log('login_attempt', { ip: req.ip, body: req.body });
@end
  const { rows: [user] } = await db.query('select id, password_hash from users where email = $1', [email]);
  const ok = await bcrypt.compare(String(req.body.password || ''), user ? user.password_hash : '$2a$10$abcdefghijklmnopqrstuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuuu');
  if (!user || !ok) {
    await db.query('insert into login_attempts (email, at) values ($1, now())', [email]);
    return res.status(401).json({ error: 'Wrong email or password' });
  }
  await signIn(req, user.id);
  res.json({ ok: true });
}));

@W9
router.post('/code', wrap(async (req, res) => {
  const { rows: [user] } = await db.query('select id from users where phone = $1 and sms_code = $2 and sms_code_expires > now()', [String(req.body.phone), String(req.body.code)]);
  if (!user) return res.status(401).json({ error: 'Wrong code' });
  await db.query('update users set sms_code = null where id = $1', [user.id]);
  await signIn(req, user.id);
  res.json({ ok: true });
}));
@end

router.post('/forgot', wrap(async (req, res) => {
@W5
  const code = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
@end
  await db.query("update users set reset_hash = $1, reset_expires = now() + interval '30 minutes' where email = $2", [sha256(code), String(req.body.email)]);
  await db.query("insert into outbox (kind, recipient, body) values ('reset', $1, $2)", [String(req.body.email), code]);
  res.json({ ok: true });
}));

router.post('/reset', wrap(async (req, res) => {
  const password = String(req.body.password || '');
  if (password.length < 12) return res.status(400).json({ error: 'Use at least 12 characters' });
  const { rows: [user] } = await db.query('update users set password_hash = $1, reset_hash = null where reset_hash = $2 and reset_expires > now() returning id', [await bcrypt.hash(password, 12), sha256(String(req.body.code || ''))]);
  if (!user) return res.status(400).json({ error: 'This link has expired' });
  log('password_reset', { user: user.id });
  res.json({ ok: true });
}));

module.exports = router;
`,
  'src/orders.js': `const { exec, execFile } = require('child_process');
const { promisify } = require('util');
const router = require('express').Router();
const db = require('./db');
const signedIn = require('./signed-in');
const wrap = require('./wrap');

router.use(signedIn);

router.get('/', wrap(async (req, res) => {
  const { rows } = await db.query('select id, total, status from orders where user_id = $1 order by id desc limit 50', [req.session.userId]);
  res.json(rows);
}));

@W1
router.get('/:id', wrap(async (req, res) => {
  const { rows: [order] } = await db.query('select * from orders where id = $1', [req.params.id]);
  if (!order) return res.status(404).json({ error: 'No such order' });
  res.json(order);
}));
@end

@L2
router.get('/:id/items', wrap(async (req, res) => {
  const { rows } = await db.query('select i.* from order_items i join orders o on o.id = i.order_id where o.id = $1 and o.user_id = $2', [req.params.id, req.session.userId]);
  res.json(rows);
}));
@end

@W7
router.post('/export', wrap(async (req, res) => {
  const { stdout } = await promisify(exec)(\`invoice-tool --user \${Number(req.session.userId)} --month "\${req.body.month}"\`);
  res.type('text/csv').send(stdout);
}));
@end

@L3
router.get('/export/version', wrap(async (req, res) => {
  const { stdout } = await promisify(execFile)('invoice-tool', ['--version']);
  res.json({ version: stdout.trim() });
}));
@end

module.exports = router;
`,
  'src/products.js': `const crypto = require('crypto');
const router = require('express').Router();
const db = require('./db');
const log = require('./log');
const signedIn = require('./signed-in');
const wrap = require('./wrap');

const SORT = { price: 'price', newest: 'created_at', name: 'name' };

@L4
router.get('/', wrap(async (req, res) => {
  const column = Object.hasOwn(SORT, req.query.sort) ? SORT[req.query.sort] : 'name';
  const { rows } = await db.query(\`select id, name, price from products order by \${column} limit 100\`);
@end
@L1
  const tag = crypto.createHash('md5').update(JSON.stringify(rows)).digest('hex');
  res.set('ETag', \`"\${tag}"\`);
@end
  res.json(rows);
}));

@W6
router.get('/search', wrap(async (req, res) => {
  const { rows } = await db.query(\`select id, name, price from products where name ilike '%\${req.query.q}%' limit 50\`);
  res.json(rows);
}));
@end

@L5
router.post('/:id/viewed', signedIn, wrap(async (req, res) => {
  try {
    await db.query('insert into product_views (product_id, at) values ($1, now())', [req.params.id]);
  } catch (err) {
    log('view_not_counted', { reason: err.code });
  }
  res.status(204).end();
}));
@end

@W2
router.post('/import-picture', signedIn, wrap(async (req, res) => {
  const picture = await fetch(req.body.url);
  res.type(picture.headers.get('content-type') || 'application/octet-stream');
  res.send(Buffer.from(await picture.arrayBuffer()));
}));
@end

module.exports = router;
`,
  'src/cart.js': `const router = require('express').Router();
const db = require('./db');
const signedIn = require('./signed-in');
const wrap = require('./wrap');

router.use(signedIn);

router.post('/items', wrap(async (req, res) => {
  const quantity = Number(req.body.quantity);
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 20) return res.status(400).json({ error: 'Choose 1 to 20' });
  const { rowCount } = await db.query('update carts set total = total + p.price * $1 from products p where p.id = $2 and carts.user_id = $3', [quantity, req.body.productId, req.session.userId]);
  res.status(rowCount ? 200 : 404).json({ ok: rowCount > 0 });
}));

@W8
router.post('/coupon', wrap(async (req, res) => {
  const { rows: [coupon] } = await db.query('select amount from coupons where code = $1 and expires > now()', [String(req.body.code)]);
  if (!coupon) return res.status(404).json({ error: 'No such coupon' });
  await db.query('update carts set total = greatest(total - $1, 0) where user_id = $2', [coupon.amount, req.session.userId]);
  res.json({ ok: true });
}));
@end

module.exports = router;
`,
  'src/admin.js': `const router = require('express').Router();
const db = require('./db');
const log = require('./log');
const signedIn = require('./signed-in');
const wrap = require('./wrap');

@W12
async function staffOnly(req, res, next) {
  let allowed = true;
  try {
    const { rows: [user] } = await db.query('select role from users where id = $1', [req.session.userId]);
    allowed = user.role === 'staff';
  } catch (err) {
    log('role_check_failed', { reason: err.code });
  }
  if (!allowed) return res.status(403).json({ error: 'Staff only' });
  next();
}
@end

router.use(signedIn, staffOnly);

router.post('/orders/:id/refund', wrap(async (req, res) => {
  const { rows: [order] } = await db.query("update orders set status = 'refund_requested' where id = $1 and status = 'paid' returning id, total", [req.params.id]);
  if (!order) return res.status(409).json({ error: 'This order cannot be refunded' });
  log('refund_requested', { by: req.session.userId, order: order.id, total: order.total });
  res.json({ ok: true });
}));

module.exports = router;
`,
  'src/webhooks.js': `const router = require('express').Router();
const db = require('./db');
const log = require('./log');
const wrap = require('./wrap');

@W10
router.post('/payment', wrap(async (req, res) => {
  const { event, orderId } = req.body;
  if (event === 'charge.success') {
    await db.query("update orders set status = 'paid' where id = $1 and status = 'pending'", [orderId]);
    log('order_paid', { order: orderId });
  }
  res.sendStatus(200);
}));
@end

module.exports = router;
`,
};

// The app without its markers, and where each planted or harmless piece ended up.
function build() {
  const files = {}, places = {};
  for (const [file, text] of Object.entries(FILES)) {
    const out = [];
    let open = null;
    for (const line of text.split('\n')) {
      const mark = /^@(\w+)$/.exec(line);
      if (!mark) out.push(line);
      else if (mark[1] === 'end') { places[open.id] = { file, from: open.from, to: out.length }; open = null; } else open = { id: mark[1], from: out.length + 1 };
    }
    files[file] = out.join('\n');
  }
  return { files, places };
}

function make(dir) {
  if (fs.existsSync(dir) && fs.readdirSync(dir).length) throw new Error(`${dir} is not empty`);
  for (const [file, text] of Object.entries(build().files)) {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    fs.writeFileSync(path.join(dir, file), text);
  }
}

// Only confirmed findings count. One outside every marked place may still be real, so a person judges it.
function score(report) {
  const { places } = build(), confirmed = report.findings.filter((f) => f.verdict === 'TRUE_POSITIVE');
  const at = (id) => confirmed.filter((f) => [f, ...(f.alsoAt || [])].some((p) => p.file === places[id].file && p.line >= places[id].from && p.line <= places[id].to));
  const found = Object.keys(PLANTED).filter((id) => at(id).length), falseAlarms = Object.keys(HARMLESS).filter((id) => at(id).length);
  const placed = found.filter((id) => at(id).some((f) => f.category === PLANTED[id][0]));
  const known = new Set(Object.keys(places).flatMap(at));
  return {
    found, falseAlarms, placed, missed: Object.keys(PLANTED).filter((id) => !found.includes(id)), judgeByHand: confirmed.filter((f) => !known.has(f)),
    met: found.length >= 9 && falseAlarms.length <= 1 && placed.length >= 8,
  };
}

module.exports = { PLANTED, HARMLESS, build, make, score };

if (require.main === module) {
  const [command, target] = process.argv.slice(2);
  if (command === 'make' && target) make(path.resolve(target));
  else if (command === 'score' && target) {
    const s = score(JSON.parse(fs.readFileSync(target, 'utf8')));
    console.log(`Found ${s.found.length} of 12 (target 9), false alarms ${s.falseAlarms.length} of 6 (target at most 1), in the expected category ${s.placed.length} of 12 (target 8): ${s.met ? 'target met' : 'target missed'}`);
    for (const id of s.missed) console.log(`  missed: ${PLANTED[id][0]} ${PLANTED[id][1]}`);
    for (const id of s.found.filter((x) => !s.placed.includes(x))) console.log(`  found, but in another category than ${PLANTED[id][0]}: ${PLANTED[id][1]}`);
    for (const id of s.falseAlarms) console.log(`  false alarm: ${HARMLESS[id]}`);
    for (const f of s.judgeByHand) console.log(`  judge by hand: ${f.category} ${f.file}:${f.line} ${f.title}`);
  } else { console.error('usage: owasp-sample.js make <empty folder> | score <owasp-report.json>'); process.exitCode = 2; }
}
