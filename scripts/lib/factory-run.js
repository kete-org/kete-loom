'use strict';

// The unattended factory: `kete-loom factory run`. The loop is this program, not a model. It asks the engine what
// comes next, starts a fresh headless agent for that one step, commits what it left, and lets the engine run the
// gates. No agent calls the engine, so none can record its own result.
// Exit codes: 0 release candidate ready, 2 only parked work is left, 3 the budget is spent, 4 failed or not ready.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, execFileSync } = require('child_process');
const { prompt } = require('./factory-prompts');

const SKILLS = path.join(__dirname, '..', '..', 'skills');
const FACTORY = path.join(SKILLS, 'software-factory', 'scripts');
const ENGINE = path.join(FACTORY, 'factory.js');
const { locate } = require(path.join(FACTORY, 'repo.js'));
const { openStore } = require(path.join(FACTORY, 'store.js'));
const { ACTIVE, epicsOf, finishedIn } = require(path.join(FACTORY, 'state.js'));
const { openTracker } = require(path.join(FACTORY, 'tracking.js'));

const HOSTS = ['claude', 'kete', 'codex'];
const CODES = { done: 0, parked_only: 2, budget: 3 };
const MODEL = { plan: 'plan', 'plan-check': 'review', tests: 'plan', build: 'build', integrate: 'build', review: 'review', evaluate: 'evaluate', security: 'review', docs: 'review', fix: 'plan' };
const WRITES = ['plan', 'tests', 'build', 'integrate'];

class StepFailed extends Error {}
class NotReady extends Error {}

// By name, and rather too much than too little; --pass-env brings one back.
const SECRET = /TOKEN|SECRET|PASSW|PASSPHRASE|(?:^|_)PASS(?:_|$)|[^D]_?PWD$|CREDENTIAL|AUTH(?!OR)|API_?KEY|PRIVATE|(?:^|_)KEYS?(?:_|$)|(?:^|_)PAT$|^AWS_|^KUBECONFIG$/i;
const TRACKER = /^(?:JIRA|CONFLUENCE|AZURE_DEVOPS)_/;
const CLOUD = ['AWS_SECRET_ACCESS_KEY', 'AWS_SESSION_TOKEN', 'GOOGLE_APPLICATION_CREDENTIALS', 'AZURE_CLIENT_SECRET', 'KUBECONFIG'];

// Names, never values, of what looks like access to a live system.
function productionSecrets(env, pass = []) {
  return Object.entries(env).filter(([name, value]) => value && !pass.includes(name) && (
    CLOUD.includes(name)
    || (/(?:^|_)(?:PROD|PRODUCTION|LIVE)(?:_|$)/i.test(name) && SECRET.test(name))
    || /^(?:sk|rk)_live_/.test(value)
    || (!/proxy/i.test(name) && /^[a-z][a-z0-9+]*:\/\/[^/@\s]*:[^/@\s]+@(?!localhost\b|127\.|\[::1\])/i.test(value))
  )).map(([name]) => name);
}
// An agent gets its own host's sign-in and no other secret; the engine, which runs the project's code, not even that.
const without = (env, keep) => Object.fromEntries(Object.entries(env).filter(([name]) => !SECRET.test(name) || keep(name)));

function parseAnswer(text) {
  const found = [...text.matchAll(/```json\s*\n([\s\S]*?)\n\s*```/g)].pop();
  try {
    return JSON.parse(found ? found[1] : text);
  } catch {
    throw new StepFailed('it gave no answer in the agreed form');
  }
}

// Without the repository's hooks, which a story can change, and without secrets. Signing a commit may need the SSH agent.
const git = (cwd, ...args) => execFileSync('git', ['-c', 'core.hooksPath=/dev/null', ...args], { cwd, env: without(process.env, (n) => n === 'SSH_AUTH_SOCK'), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const dirty = (dir) => git(dir, 'status', '--porcelain', '-uall');
const read = (file) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '');
function write(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}
const tail = (file) => read(file).slice(-6000);

// One driver per run. A lock whose program is gone is taken over.
// shortcut: two drivers started in the same instant after a crash could both take it, use the store's lock if that bites
function driverLock(dir) {
  const file = path.join(dir, 'driver.lock');
  const pid = Number(read(file));
  if (pid && pid !== process.pid) {
    let alive = true;
    try {
      process.kill(pid, 0);
    } catch (e) {
      alive = e.code !== 'ESRCH';
    }
    if (alive) throw new NotReady(`another factory run is going (process ${pid})`);
    fs.rmSync(file, { force: true });
  }
  try {
    fs.writeFileSync(file, String(process.pid), { flag: 'wx' });
  } catch (e) {
    if (e.code === 'EEXIST') throw new NotReady('another factory run just started');
    throw e;
  }
  return () => fs.rmSync(file, { force: true });
}

// The scanners run here, outside the model, on a fresh clone. `missing` names what could not be checked.
function scan(dir, env) {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'kete-loom-scan-'));
  const run = (script, ...args) => execFileSync(process.execPath, [path.join(SKILLS, 'code-scanning', 'scripts', script), ...args], { encoding: 'utf8', env, stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 26 });
  try {
    run('run-scanners.js', dir, '--out', out);
    const text = run('normalise.js', out);
    const { tools } = JSON.parse(read(path.join(out, 'run.json')));
    const missing = tools.filter((t) => t.name === 'osv-scanner' && t.status !== 'ok').map(() => 'known vulnerabilities in dependencies (install osv-scanner)');
    return { text: `${text}\n${read(path.join(out, 'findings.json')).slice(0, 30000)}`, missing };
  } finally {
    fs.rmSync(out, { recursive: true, force: true });
  }
}

async function run(opts) {
  const { cwd = process.cwd(), env = process.env, log = (l) => console.error(l), sleep = (ms) => new Promise((r) => setTimeout(r, ms)), signal, scanner = scan, pass = [] } = opts;
  const host = typeof opts.host === 'object' ? opts.host : require(`./factory-hosts/${opts.host || 'claude'}.js`);
  const where = locate(cwd);
  const keep = (name) => pass.includes(name);
  const engineEnv = without(env, (name) => keep(name) || TRACKER.test(name) || name === 'KETE_LOOM_STATE_DIR');
  const agentEnv = without(env, (name) => keep(name) || host.ownEnv.test(name));
  delete agentEnv.KETE_LOOM_STATE_DIR; // It leads to the holdout scenarios.
  const pause = (ms) => Promise.race([sleep(ms), ...(signal ? [new Promise((r) => signal.addEventListener('abort', r, { once: true }))] : [])]);

  // The engine as a separate program, exactly as a person would call it.
  function engine(...args) {
    return new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [ENGINE, '--json', ...(opts.run ? ['--run', opts.run] : []), ...args], { cwd: where.main, env: engineEnv, stdio: ['ignore', 'pipe', 'pipe'] });
      let [stdout, stderr] = ['', ''];
      child.stdout.on('data', (d) => (stdout += d));
      child.stderr.on('data', (d) => (stderr += d));
      child.on('error', reject);
      child.on('close', (code) => (code === 0 || (code === 1 && stdout) ? resolve({ ok: code === 0, ...JSON.parse(stdout) }) : reject(new Error(stderr.trim() || `the engine stopped with ${code}`))));
    });
  }
  const must = async (...args) => {
    const out = await engine(...args);
    if (out.warning) log(`  ${out.warning}`);
    if (out.refused) throw new StepFailed(out.refused);
    return out;
  };

  const status = await engine('status');
  const store = openStore(path.join(where.runs, status.run));
  opts.run = status.run;
  const state = () => store.load().state;
  const { config, contract } = state();
  const mayGoOn = () => {
    const now = state().contract;
    if (now.signed && (now.at !== contract.at || now.how !== contract.how)) throw new NotReady('the contract was signed again; start the run again to use it');
  };
  const problems = [];
  const secrets = productionSecrets(env, pass);
  if (!contract.signed) problems.push('the contract is not signed: run "kete-loom factory sign" at a terminal');
  else if (contract.how !== 'terminal') problems.push('the contract was approved in a chat; an unattended run needs "kete-loom factory sign" at a terminal');
  if (config.mode !== 'auto') problems.push('the contract says "guided", which needs a person at every step');
  if (!Object.values(state().stories).every((s) => s.key)) problems.push('the stories came from a file; an unattended run needs them in a tracker, with their criteria');
  if (secrets.length) problems.push(`these look like access to a live system: ${secrets.join(', ')}. Unset them, or name them with --pass-env if they are harmless`);
  if (config.budget.spendUsd && !host.countsUsd) problems.push(`${host.name} does not report what it spends, and the contract has a spending limit`);
  const local = host.projectConfig.filter((f) => fs.existsSync(path.join(where.main, f)));
  if (local.length && !opts.trustProjectConfig) problems.push(`this repository has agent settings that can run commands or connect servers: ${local.join(', ')}. Read them, then add --trust-project-config`);
  for (const c of (await engine('preflight')).checks) if (!c.ok) problems.push(`${c.name}: ${c.note}`);
  try {
    log(`host: ${host.name} ${await host.check()}`);
  } catch (e) {
    problems.push(e.message);
  }
  const allowed = (story) => [...new Set([...state().checks, ...config.setup, ...(story && story.locks ? [story.locks.command.join(' ')] : []), ...config.unattended.allow, 'git status', 'git diff', 'git log', 'git show'])];
  if (opts.dryRun) {
    for (const p of problems) log(`not ready: ${p}`);
    log(`next: ${JSON.stringify(await engine('next', '--owner', 'driver-1'))}`);
    log(`sessions may run: ${allowed().join(', ')}`);
    log(`sessions may reach: ${config.unattended.domains.join(', ') || 'no outside hosts'}`);
    log(`stories at a time: ${config.parallel}; at most $${config.unattended.sessionUsd} and ${config.budget.storyMinutes} minutes a session`);
    return problems.length ? 4 : 0;
  }
  if (problems.length) throw new NotReady(problems.join('\n'));
  const unlock = driverLock(store.dir);

  const work = (id, name) => path.join(store.dir, 'work', `${id}-a${state().stories[id].attempt}`, name);
  const { holdout: hidden } = await must('holdout');
  const evidenceDir = path.join(where.main, '.planning', 'factory', status.run, 'evidence');
  const integration = config.git.integration.replace('{run}', status.run);
  let counter = 0;

  // What sessions that are running may still spend. Several at once must not be promised the same money.
  let reserved = 0;
  const forMoney = [];
  const left = () => (config.budget.spendUsd ? config.budget.spendUsd - state().usd - reserved : Infinity);
  // Whether n sessions may start side by side. If not, they run one after the other, so a budget buys the same work.
  const roomFor = (n) => left() >= n * config.unattended.sessionUsd && state().sessions + n <= config.budget.sessions;

  // One fresh agent session, counted against the budget. Rate limits are waited out and cost no attempt.
  async function session(name, dir, ctx, id) {
    const writes = WRITES.includes(name);
    const before = writes ? null : [git(dir, 'rev-parse', 'HEAD'), dirty(dir)].join();
    const may = allowed(id && state().stories[id]);
    const text = prompt(name, { may, fresh: host.freshFolder, setup: config.setup, checks: state().checks, ...ctx });
    for (let tries = 0; ; tries++) {
      const model = config.models[MODEL[name]];
      const minutes = config.budget.storyMinutes;
      // Such a host starts from the last commit, so what an earlier try left must not be in the way.
      if (host.freshFolder && writes && dirty(dir)) {
        if (['build', 'integrate'].includes(name)) commit(dir, `wip(${id}): left by an earlier session`);
        else git(dir, 'stash', 'push', '-q', '-u', '-m', `factory: left before the ${name} session`);
      }
      // Nothing may be awaited between the last look at the money and reserving it.
      while (reserved && left() < config.unattended.sessionUsd) {
        await new Promise((r) => forMoney.push(r));
        if ((await engine('status')).spent) throw new StepFailed('the budget is spent');
      }
      const cap = Math.min(config.unattended.sessionUsd, Math.max(0.01, left()));
      reserved += cap;
      let out;
      try {
        out = await host.run({
          name, story: id, prompt: text, cwd: dir, env: agentEnv, write: writes, minutes, signal, model: model === 'default' ? null : model, trustProjectConfig: opts.trustProjectConfig,
          usd: cap, allow: may, domains: config.unattended.domains, hide: [hidden], gitDir: git(dir, 'rev-parse', '--path-format=absolute', '--git-common-dir'),
        });
        // A session that was cut off cannot say what it cost, so count all it was allowed to spend.
        const cost = out.usd ?? (host.countsUsd && !out.limited ? cap : 0);
        if (cost || !out.limited) await engine('session', '--usd', String(cost), ...(id ? ['--story', id] : []));
      } finally {
        reserved -= cap;
        if (reserved < 1e-9) reserved = 0; // Fractions of a cent that adding and taking away leaves.
        forMoney.splice(0).forEach((r) => r());
      }
      if (signal && signal.aborted) throw new Error('interrupted');
      write(path.join(store.dir, 'logs', 'sessions', `${Date.now()}-${++counter}-${id || 'run'}-${name}.json`), JSON.stringify({ name, story: id, ...out }, null, 2));
      if (out.limited && tries < 6) {
        const wait = Math.min(60 * 2 ** tries, 1800);
        log(`${host.name} is rate limited; trying again in ${wait} seconds`);
        if ((await engine('status')).spent) throw new StepFailed('the budget is spent');
        await pause(wait * 1000);
        if (signal && signal.aborted) throw new Error('interrupted');
        continue;
      }
      if (out.denied.length) log(`  refused in ${name}: ${[...new Set(out.denied)].slice(0, 5).join('; ')}`);
      if (!out.ok) throw new StepFailed(`the ${name} session stopped: ${out.error}`);
      if (!writes && [git(dir, 'rev-parse', 'HEAD'), dirty(dir)].join() !== before) {
        // An evaluator's test data is expected in its own clone. Anywhere else the verdict is worth nothing.
        if (id) {
          git(dir, 'stash', 'push', '-q', '-u', '-m', `factory: left by the ${name} session`);
          throw new StepFailed(`the ${name} session changed files, which it may not`);
        }
      }
      return out.text;
    }
  }
  function commit(dir, message, only) {
    try {
      git(dir, 'add', '-A', ...(only ? ['--', only] : []));
      if (git(dir, 'diff', '--cached', '--name-only')) git(dir, 'commit', '-q', '-m', message);
    } catch (e) {
      throw new StepFailed(`git could not commit: ${String(e.stderr || e.message).trim()}`);
    }
  }

  // Merging and claiming touch the shared branch, so one at a time.
  let queue = Promise.resolve();
  const alone = (fn) => {
    const result = queue.then(fn);
    queue = result.catch(() => {});
    return result;
  };

  // One step of one story. Everything it needs is on disk, so a run that was cut off goes on from the same step.
  async function advance(id, owner) {
    const me = ['--owner', owner];
    await must('worktree', id);
    const s = await must('story', id);
    const dir = s.worktree;
    const locked = s.locks ? Object.keys(s.locks.files) : [];
    const feedbackFile = work(id, 'feedback.md');
    const planFile = work(id, 'plan.md');
    const ctx = { story: s, feedback: read(feedbackFile), locked, base: integration, planFile: `.planning/evidence/${id}/plan.md`, plan: read(planFile), packages: config.dependencies.allowNew ? `allowed under ${config.dependencies.licences.join(', ')}` : 'none' };
    const testsFile = path.join(store.dir, 'work', `${id}-tests.json`);
    const park = (reason) => {
      fs.rmSync(testsFile, { force: true }); // The answer may change what has to be tested.
      return must('park', id, ...me, '--reason', reason);
    };
    const fail = (reason) => must('advance', id, 'failed', ...me, '--reason', reason.slice(0, 1000));
    if (s.sessions >= config.budget.storySessions) return park(`it used its ${s.sessions} sessions; last problem: ${ctx.feedback.split('\n')[0] || 'none noted'}`);

    // Back to the builder; once its rounds are used up, one new plan; then the attempt has failed.
    async function rework(reason, details) {
      write(feedbackFile, `${reason}\n\n${details}`);
      const why = reason.slice(0, 1000);
      if (!(await engine('advance', id, 'building', ...me, '--reason', why)).refused) return;
      if ((await engine('advance', id, 'claimed', ...me, '--reason', why)).refused) return fail(why);
      fs.rmSync(planFile, { force: true });
    }
    // A step that is refused is tried once more with the reason; the same mistake twice ends the attempt.
    async function again(name, reason) {
      const file = work(id, `${name}.tries`);
      if (read(file)) {
        fs.rmSync(file);
        return fail(reason);
      }
      write(file, '1');
      write(feedbackFile, reason);
    }

    // The acceptance tests, committed, and what their author said about them. They depend on the story alone, so they
    // are kept until they are locked, also when the plan is refused or the story has to wait for its turn.
    async function acceptance(feedback, disputed) {
      const { spec, attempt } = state().stories[id];
      const kept = JSON.parse(read(testsFile) || 'null');
      if (kept && kept.spec === spec && !disputed) {
        if (kept.attempt === attempt) return kept.answer;
        const from = git(dir, 'rev-parse', 'HEAD');
        try {
          if (kept.from !== kept.to) git(dir, 'cherry-pick', `${kept.from}..${kept.to}`);
          write(testsFile, JSON.stringify({ ...kept, attempt, from, to: git(dir, 'rev-parse', 'HEAD') }));
          return kept.answer;
        } catch (e) {
          log(`  ${id}: its tests no longer fit and are written again (${String(e.stderr || e.message).trim().split('\n')[0]})`);
          git(dir, 'reset', '-q', '--hard', from); // The folder of a new attempt; nobody has worked in it yet.
        }
      }
      fs.rmSync(testsFile, { force: true });
      fs.rmSync(path.join(dir, ctx.planFile), { force: true }); // It comes back once the tests are locked.
      const from = git(dir, 'rev-parse', 'HEAD');
      const answer = parseAnswer(await session('tests', dir, { ...ctx, plan: undefined, feedback, disputed }, id));
      if (answer.status === 'needs_person' || (disputed && answer.status === 'refused')) return answer;
      commit(dir, `test(${id}): acceptance tests`);
      write(testsFile, JSON.stringify({ spec, attempt, from, to: git(dir, 'rev-parse', 'HEAD'), answer }));
      return answer;
    }

    // A plan, and what another session thinks of it. Both work in a folder of their own, so the tests can be written at
    // the same time by someone who cannot see it.
    // shortcut: that folder has no installed packages; run the setup there if planners turn out to need them.
    async function planning() {
      const desk = path.join(path.dirname(dir), `plan-${path.basename(dir)}`);
      fs.rmSync(desk, { recursive: true, force: true });
      git(where.main, 'worktree', 'add', '-q', '-f', '--detach', desk, git(dir, 'rev-parse', 'HEAD'));
      try {
        if (!ctx.plan) {
          const a = parseAnswer(await session('plan', desk, ctx, id));
          if (a.status === 'needs_person') return { question: String(a.question) };
          const text = read(path.join(desk, ctx.planFile));
          if (!text.trim()) return { refused: `there was no plan in ${ctx.planFile}` };
          write(work(id, 'files'), (a.files || []).map(String).join(','));
          write(planFile, text);
          ctx.plan = text;
        }
        return parseAnswer(await session('plan-check', desk, ctx, id));
      } finally {
        git(where.main, 'worktree', 'remove', '--force', desk);
      }
    }

    log(`${id} ${s.state}${s.rounds ? ` (round ${s.rounds})` : ''}`);
    if (['verifying', 'reviewing'].includes(s.state) && dirty(dir)) git(dir, 'stash', 'push', '-q', '-u', '-m', 'factory: left by a session that was cut off');

    if (s.state === 'claimed') {
      // The tests' author never sees the plan, so nothing is gained by waiting for it. If this goes wrong, the tests are
      // written in the next step, as they are when there is no money for two sessions at once.
      const early = read(testsFile) || roomFor(2) ? acceptance().catch((e) => {
        if (!(e instanceof StepFailed)) throw e;
        log(`  ${id}: ${e.message}`);
        return {};
      }) : {};
      const [planned, tests] = await Promise.allSettled([planning(), early]);
      for (const p of [tests, planned]) if (p.status === 'rejected') throw p.reason;
      const a = planned.value;
      const questions = [a.question, tests.value.status === 'needs_person' && tests.value.question].filter(Boolean);
      if (questions.length) return park(questions.join('\n\n'));
      if (a.refused) return again('plan', a.refused);
      const file = work(id, 'plan-check.md');
      write(file, `Gate: plan   Story: ${id}\nJudged by: ${host.name}, a session that did not write it\nResult: ${a.result}\n\n${a.findings}\n`);
      await must('gate', id, 'plan', '--result', a.result === 'pass' ? 'pass' : 'fail', '--evidence', file, ...me);
      if (a.result !== 'pass') {
        fs.rmSync(planFile);
        return again('plan', `the plan was refused: ${a.findings}`);
      }
      fs.rmSync(feedbackFile, { force: true });
      const files = read(work(id, 'files'));
      const out = await engine('advance', id, 'planned', ...me, ...(files ? ['--files', files] : [])).catch((e) => ({ refused: e.message }));
      if (out.refused) {
        fs.rmSync(planFile);
        return again('plan', out.refused);
      }
      if (out.waitsFor) log(`${id} waits for ${out.waitsFor}, which changes the same files`);
      return undefined;
    }

    if (s.state === 'planned' || s.locks?.open) {
      const disputed = s.locks?.open;
      const a = await acceptance(ctx.feedback, disputed);
      if (a.status === 'needs_person') return park(String(a.question));
      if (disputed && a.status === 'refused') {
        commit(dir, `test(${id}): the locked tests stay`);
        write(feedbackFile, `The author of the tests looked again. The test is right: ${a.reason}`);
        return must('lock-tests', id, ...locked, ...me, '--reason', `their author kept them: ${a.reason}`.slice(0, 1000), '--', ...s.locks.command);
      }
      const files = (a.files || []).map(String);
      // After a new plan the code of the first one is still there, so some tests may pass.
      const reason = disputed || (s.history.some((h) => h.to === 'claimed') && 'planned again; the code of the first plan is still there');
      const out = await engine('lock-tests', id, ...files, ...me, ...(reason ? ['--reason', String(reason)] : []), ...(a.setup ? ['--setup', String(a.setup)] : []), '--', ...String(a.command || '').trim().split(/\s+/)).catch((e) => ({ refused: e.message }));
      fs.rmSync(testsFile, { force: true });
      if (out.refused) return again('tests', out.refused);
      if ((a.holdouts || []).length) {
        const { holdout } = await must('holdout');
        write(path.join(holdout, `${id}.md`), a.holdouts.map((h, i) => `## H${i + 1} ${h.title}\n\n${h.steps}\n\nExpected: ${h.expect}\n`).join('\n'));
      }
      fs.rmSync(feedbackFile, { force: true });
      return undefined;
    }

    if (s.state === 'tests_locked') {
      write(path.join(dir, ctx.planFile), ctx.plan);
      commit(dir, `docs(planning): ${id} plan`, '.planning');
      return must('advance', id, 'building', ...me);
    }

    if (s.state === 'building') {
      const last = s.history.at(-1);
      const meets = s.rounds > 0 && last?.to === 'building' && /^integration:/.test(last.reason || '');
      if (meets && !read(work(id, 'merged'))) {
        try {
          git(dir, 'merge', '-q', '--no-edit', integration);
        } catch (e) {
          if (!git(dir, 'diff', '--name-only', '--diff-filter=U')) throw e;
          // Committed with its markers, so a host that works from HEAD sees them too.
          commit(dir, `chore(${id}): merge the integrated work, conflicts still open`);
        }
        write(work(id, 'merged'), git(dir, 'rev-parse', 'HEAD'));
      }
      const a = parseAnswer(await session(meets ? 'integrate' : 'build', dir, { ...ctx, feedback: ctx.feedback || s.history.at(-1)?.reason }, id));
      if (a.status === 'needs_person') return park(String(a.question));
      if (a.status === 'test_wrong') {
        commit(dir, `feat(${id}): ${s.title}, unfinished`);
        return must('unlock-tests', id, ...me, '--reason', String(a.question).slice(0, 1000));
      }
      commit(dir, `feat(${id}): ${s.title}`);
      fs.rmSync(work(id, 'merged'), { force: true });
      return must('advance', id, 'verifying', ...me);
    }

    if (s.state === 'verifying') {
      const marked = git(dir, 'diff', '--name-only', '--diff-filter=d', `${integration}...HEAD`).split('\n').filter((f) => f && /^(?:<{7}|>{7}) /m.test(read(path.join(dir, f))));
      if (marked.length) return rework('conflict markers are left', marked.join('\n'));
      const out = await must('gate', id, 'checks', ...me);
      if (!out.ok) return rework(`checks: ${out.failures.join('; ')}`, `The end of the output:\n\n${tail(out.evidence)}`);
      return must('advance', id, 'reviewing', ...me);
    }

    // Reviewing: the code is reviewed with its epic, so all that is left is the merge.
    const out = await alone(() => must('integrate', id, ...me));
    if (out.ok) log(`${id} integrated`);
    else write(work(id, 'feedback.md'), `${out.failures.join('\n')}\n\nThe end of the output:\n\n${tail(out.evidence)}`);
    return undefined;
  }

  // A step that throws is tried once more before the story pays for it.
  async function step(id, owner) {
    // Sessions, checks and waiting for a merge give no sign of life by themselves, so keep the claim.
    const beat = setInterval(() => engine('heartbeat', id, '--owner', owner).catch(() => {}), (config.budget.storyMinutes * 60000) / 3);
    for (let tries = 0; ; tries++) {
      try {
        const out = await advance(id, owner);
        clearInterval(beat);
        return out;
      } catch (e) {
        if (tries || !(e instanceof StepFailed)) clearInterval(beat);
        if (!(e instanceof StepFailed)) throw e;
        log(`  ${id}: ${e.message}`);
        if (!ACTIVE.includes(state().stories[id].state) || (await engine('status')).spent) return clearInterval(beat);
        if (tries) return engine('advance', id, 'failed', '--owner', owner, '--reason', e.message.slice(0, 1000));
      }
    }
  }

  const verdict = async (target, gate, commitId, result, text) => {
    const file = path.join(evidenceDir, `${target}-${gate}-${commitId.slice(0, 12)}.md`);
    write(file, text);
    return engine('gate', target, gate, '--result', result, '--evidence', path.relative(where.main, file), ...(result === 'fail' && gate !== 'product' ? ['--reason', 'see the evidence'] : []));
  };

  // What the scanners say about a commit, asked once: they can take minutes, and the answer stays the same.
  const scans = new Map();
  const scanned = async (dir, commitId) => {
    if (!scans.has(commitId)) scans.set(commitId, await scanner(dir, engineEnv));
    return scans.get(commitId);
  };

  // The clean clone comes first, because it is free. The rest is judged side by side, each in a clone of its own, so
  // one repair round gets everything that was found. `judged` keeps what a second try need not ask again.
  async function evaluate(target, gates, judged) {
    const { candidate, commit: commitId } = await must('candidate');
    const open = gates.filter((g) => !judged.has(g));
    const now = open[0] === 'clean-clone' || !roomFor(open.length) ? open.slice(0, 1) : open;
    const dirs = now.map((gate, i) => {
      if (!i) return candidate;
      git(where.main, 'clone', '-q', '--no-hardlinks', candidate, `${candidate}-${gate}`);
      git(`${candidate}-${gate}`, 'remote', 'remove', 'origin');
      return `${candidate}-${gate}`;
    });
    // Recorded in order: when the product's verdict parks the target, the others are not asked again.
    let before = Promise.resolve();
    const ended = await Promise.allSettled(now.map((gate, i) => {
      const inTurn = before;
      const done = judge(target, gate, dirs[i], commitId, () => inTurn).then(() => judged.add(gate));
      before = done.catch(() => {});
      return done;
    }));
    const broken = ended.filter((e) => e.status === 'rejected').map((e) => e.reason);
    if (broken.length) throw broken.find((e) => !(e instanceof StepFailed)) || broken[0];
  }

  async function judge(target, gate, candidate, commitId, turn) {
    log(`judging ${target}: ${gate}`);
    const unscanned = (missing) => must('park', target, '--reason', `not checked: ${missing.join('; ')}. Then answer release`);
    if (gate === 'clean-clone') {
      // Before the gates that cost money, see whether the security gate can be judged at all.
      const { missing } = await scanned(candidate, commitId);
      return missing.length ? unscanned(missing) : must('gate', target, gate);
    }
    const stories = [];
    if (target !== 'release' || gate === 'product') for (const id of finishedIn(state(), target)) stories.push({ ...(await must('story', id)), commit: state().stories[id].commit });
    if (gate === 'product') {
      const { holdout } = await must('holdout');
      for (const s of stories) s.holdouts = read(path.join(holdout, `${s.story}.md`));
      let feedback;
      for (let tries = 0; tries < 2; tries++) {
        const text = await session('evaluate', candidate, { stories, commit: commitId, feedback });
        const out = await verdict(target, gate, commitId, /^\|[^|]*\|\s*FAIL\s*\|/m.test(text) ? 'fail' : 'pass', text);
        if (!out.refused) return out;
        feedback = out.refused;
      }
      return must('park', target, '--reason', `the evaluation could not be used: ${feedback}`);
    }
    const ctx = { base: git(where.main, 'merge-base', state().base, integration), licences: config.dependencies.licences };
    if (gate === 'security') {
      const found = await scanned(candidate, commitId);
      if (found.missing.length) return unscanned(found.missing);
      ctx.scan = found.text;
    }
    if (gate === 'review') Object.assign(ctx, { stories, commit: commitId });
    let a = parseAnswer(await session(gate, candidate, ctx));
    if (gate === 'review') {
      const parts = ['spec', 'quality'].map((name) => ({ name, result: 'fail', ...a[name] }));
      a = { result: parts.every((p) => p.result === 'pass' && p.findings) ? 'pass' : 'fail', findings: parts.map((p) => `## ${p.name}: ${p.result}\n\n${p.findings || 'no findings given'}`).join('\n\n') };
    }
    const ok = a.result === 'pass' && Boolean(String(a.findings || '').trim());
    await turn();
    return verdict(target, gate, commitId, ok ? 'pass' : 'fail', `Commit: ${commitId}\nJudged by: ${host.name}, a session that did not build it\nResult: ${ok ? 'pass' : 'fail'}\n\n${a.findings || 'no findings given'}\n${ctx.scan ? `\n## Scanners\n\n${ctx.scan.slice(0, 4000)}\n` : ''}`);
  }

  async function fix(target, gates) {
    const s = state();
    const { gates: judged } = s.judged[target];
    const evidence = gates.map((g) => `### ${g}\n\n${judged[g].reason || ''}\n\n${tail(path.resolve(where.main, judged[g].evidence))}`).join('\n\n');
    const epics = target === 'release' ? epicsOf(s) : [target];
    const a = parseAnswer(await session('fix', (await must('candidate')).candidate, { evidence, epics }));
    if (a.status !== 'ok' || !(a.stories || []).length) return must('park', target, '--reason', String(a.question || 'nobody could say how to repair it'));
    const round = `${status.run}:fix:${target}:${judged[gates[0]].tree.slice(0, 8)}`;
    const items = a.stories.map((x, i) => ({ type: 'story', externalKey: `${round}:${i + 1}`, parentKey: epics.includes(x.epic) ? x.epic : epics[0], title: String(x.title), description: String(x.description || ''), acceptanceCriteria: (x.acceptanceCriteria || []).map(String), priority: 'must', size: x.size === 'M' ? 'M' : 'S', requirementIds: [], dependsOn: [] }));
    const keys = await openTracker(where, config).create(items);
    const out = await must('fix', target, '--story', items.map((i) => keys[i.externalKey]).join(','));
    log(`added ${out.added.join(', ')} to repair ${target}`);
    return out;
  }

  // Judging needs the integration branch to stand still, so it is done alone too.
  async function whole({ action, target, gates }) {
    const judged = new Set();
    for (let tries = 0; ; tries++) {
      try {
        return await (action === 'fix' ? fix(target, gates) : evaluate(target, gates, judged));
      } catch (e) {
        if (!(e instanceof StepFailed)) throw e;
        log(`  ${target}: ${e.message}`);
        if ((await engine('status')).spent) return undefined;
        if (tries) return must('park', target, '--reason', e.message);
      }
    }
  }

  const refusals = {};
  let busy = 0;
  const waiting = [];
  const changed = () => new Promise((r) => waiting.push(r));
  const wakeAll = () => waiting.splice(0).forEach((r) => r());
  async function worker(n) {
    const owner = `driver-${n}`;
    for (;;) {
      if (signal && signal.aborted) return;
      const next = await alone(async () => {
        mayGoOn();
        const out = await engine('next', '--owner', owner);
        if (out.action === 'claim') {
          const claimed = await engine('claim', out.story, '--owner', owner);
          if (!claimed.refused) out.action = 'continue';
          else {
            log(`  ${out.story}: ${claimed.refused}`);
            // Asking again would give the same answer for ever.
            refusals[out.story] = (refusals[out.story] || 0) + 1;
            if (refusals[out.story] > 2) throw new Error(`${out.story} cannot be started: ${claimed.refused}`);
          }
        } else if (['evaluate', 'fix'].includes(out.action)) {
          await whole(out);
          wakeAll();
        }
        if (out.action === 'continue') busy += 1;
        return out;
      });
      if (next.action === 'continue') {
        try {
          await step(next.story, owner);
        } finally {
          busy -= 1;
          wakeAll();
        }
      } else if (['wait', 'stop'].includes(next.action)) {
        // Another worker may still finish something that gives this one work.
        if (!busy) return;
        await changed();
      }
    }
  }

  try {
    const ended = await Promise.allSettled(Array.from({ length: config.parallel }, (_, i) => worker(i + 1)));
    const stopped = signal && signal.aborted;
    const broken = ended.find((e) => e.status === 'rejected');
    if (broken && !stopped) throw broken.reason;
    const reason = stopped ? 'interrupted' : (await engine('next', '--owner', 'driver')).reason || 'another session holds the rest';
    const { report } = await must('report');
    log(read(path.join(where.main, report)).split('\n').slice(0, 3).join('\n'));
    log(`stopped: ${reason}. Report: ${report}`);
    if (reason === 'done') await deliver(report);
    if (stopped) return 130;
    return CODES[reason] ?? 4;
  } finally {
    unlock();
  }

  // Only what the contract allows. A person merges.
  async function deliver(report) {
    if (config.wiki.kind !== 'none') {
      const docs = [state().brief, '.planning/REQUIREMENTS.md', report].filter((f) => /\.md$/i.test(f) && fs.existsSync(path.join(where.main, f)));
      const out = await engine('publish', ...docs).catch((e) => ({ refused: e.message }));
      log(out.refused ? `not published: ${out.refused}` : `published: ${out.pages.join(', ')}`);
    }
    if (!config.git.push) return;
    // With the user's own sign-in, and still without the repository's hooks.
    try {
      execFileSync('git', ['-c', 'core.hooksPath=/dev/null', 'push', '-u', 'origin', integration], { cwd: where.main, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
      log(`pushed ${integration}`);
      if (config.git.openFinalPr) log(execFileSync('gh', ['pr', 'create', '--base', state().base, '--head', integration, '--title', `Factory run ${status.run}`, '--body-file', report], { cwd: where.main, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim());
    } catch (e) {
      log(`not delivered, do this yourself: ${String(e.stderr || e.message).trim()}`);
    }
  }
}

module.exports = { HOSTS, NotReady, run, productionSecrets, without, parseAnswer };
