#!/usr/bin/env node
'use strict';

// The factory engine. It keeps the run's state, decides what comes next and refuses any step whose gate has
// not passed. Exit codes: 0 done, 1 refused or not ready (the reason is printed), 2 wrong usage or setup.

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const readline = require('readline/promises');
const { ACTIVE, RELEASE, REVIEWS, Refused, apply, finishedIn, holder, isTarget, next, passed, settle, spent, wholePassed } = require('./state');
const { openStore, writeAtomic } = require('./store');
const { loadConfig, contractHash, render } = require('./contract');
const { git, locate, hasRef, detectChecks } = require('./repo');
const Gates = require('./gates');
const { report, decisions } = require('./report');
const Tracking = require('./tracking');

const USAGE = `Usage: factory.js <command> [--run <id>] [--json]

  init <brief> [--run <id>]            start a run (config: .planning/factory.json)
  import [stories.json] [--story <id,id>]
                                       add or update stories, from the tracker unless a file is given
  story <id>                           what to build: the story, its folder, and what earlier attempts and people said
  holdout                              the folder for scenarios the builder must not see
  publish <file.md>...                 put documents on the wiki the contract names
  reconcile                            bring changes people made in the tracker into the run, and show the run there
  preflight                            check what an unattended run needs
  sign                                 a person signs the contract
  next --owner <id>                    what to do now
  claim <story> --owner <id>           take a story, or take over an expired claim; opens its worktree
  worktree <story>                     open the worktree of a claimed story again
  heartbeat <story> --owner <id>       keep a claim during long work
  advance <story> <state> --owner <id> [--reason <why>] [--files <a,b/>]
                                       --files: what a planned story will change; needed when stories run in parallel
  lock-tests <story> <file>... --owner <id> [--setup <why other files changed>] [--reason <why the tests pass already, or change>] -- <command>
                                       record the acceptance tests; the command must fail for now
  gate <story> checks --owner <id>     the engine runs the project's checks and the locked tests
  gate <story> plan|spec-review|quality-review|security-review --result pass|fail --evidence <file> --owner <id>
  unlock-tests <story> --reason <why> --owner <id>
                                       let their author correct them; lock-tests again afterwards
  integrate <story> --owner <id>       merge, check the result, and move the integration branch if it is green
  candidate                            a fresh clone of the integrated work, to judge it as a user would get it
  gate <epic> product --result pass|fail --evidence <file> [--reason <what failed>]
  gate release clean-clone             the engine sets up a fresh clone and runs every check and locked test
  gate release product|security|docs --result pass|fail --evidence <file> [--reason <what failed>]
  fix <epic|release> [stories.json] [--story <id,id>]
                                       add stories that repair a failed epic or release check
  park <story|epic|release> --reason <what is needed> [--owner <id>]
  answer <story|epic|release> [--reason <answer>]
                                       a person puts parked or unclear work back
  decide <what was chosen, how to undo> [--story <id>]
  session [--usd <spend>] [--story <id>]
                                       count one agent session against the budget
  report                               write the report and a copy of the run to .planning/factory/<run>/
  status | pause | resume | stop
  rebuild [--run <id>]                 repair the run, or load the copy from .planning/ on another machine

Commands for a person ask at the terminal. If the person approved in this chat instead, add --how chat; the
contract records that, and unattended runs do not accept it.`;

class Usage extends Error {}
// Commands whose result the tracker shows.
const SHOWN = ['import', 'fix', 'reconcile', 'claim', 'advance', 'lock-tests', 'integrate', 'park', 'answer'];
const RUN_ID = /^[a-z0-9][a-z0-9-]{0,40}$/;
const OPTIONS = ['run', 'owner', 'reason', 'how', 'story', 'usd', 'result', 'evidence', 'files', 'setup'];

function parse(argv) {
  const opts = { json: false };
  const args = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') opts.json = true;
    else if (a === '--') {
      opts.command = argv.slice(i + 1);
      break;
    }
    else if (a.startsWith('--')) {
      const name = a.slice(2);
      if (!OPTIONS.includes(name)) throw new Usage(`unknown option ${a}`);
      if (argv[i + 1] === undefined) throw new Usage(`${a} needs a value`);
      opts[name] = argv[++i];
    } else args.push(a);
  }
  if (opts.run !== undefined && !RUN_ID.test(opts.run)) throw new Usage('--run takes lower-case letters, digits and dashes');
  if (opts.how !== undefined && opts.how !== 'chat') throw new Usage('--how only takes "chat"');
  if (opts.usd !== undefined && !(Number(opts.usd) >= 0)) throw new Usage('--usd takes a number');
  return { command: args.shift(), args, opts };
}

function readConfig(main) {
  const file = path.join(main, '.planning', 'factory.json');
  return loadConfig(fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '{}');
}

// The brief and config as they are on disk now.
function current(main, brief) {
  const file = path.join(main, brief);
  if (!fs.existsSync(file)) throw new Refused(`the brief ${brief} is missing from ${main}`);
  const text = fs.readFileSync(file);
  const config = readConfig(main);
  return { text, config, hash: contractHash(text, config) };
}

function openRun(where, opts, command) {
  // The copy that "report" leaves in .planning/ lets another clone go on with the run.
  const copy = opts.run && path.join(where.main, '.planning', 'factory', opts.run, 'events.jsonl');
  if (command === 'rebuild' && copy && fs.existsSync(copy) && !fs.existsSync(path.join(where.runs, opts.run))) {
    fs.mkdirSync(path.join(where.runs, opts.run), { recursive: true });
    fs.copyFileSync(copy, path.join(where.runs, opts.run, 'events.jsonl'));
  }
  const runs = fs.existsSync(where.runs) ? fs.readdirSync(where.runs).filter((d) => fs.existsSync(path.join(where.runs, d, 'events.jsonl'))) : [];
  if (opts.run && !runs.includes(opts.run)) throw new Usage(`no factory run "${opts.run}"`);
  const open = (id) => openStore(path.join(where.runs, id));
  if (opts.run) return open(opts.run);
  if (!runs.length) throw new Usage('no factory run here; start one with init <brief>');
  const live = runs.length === 1 ? runs : runs.filter((id) => open(id).load().state.status !== 'stopped');
  if (live.length !== 1) throw new Usage(`several runs (${runs.join(', ')}); choose one with --run`);
  return open(live[0]);
}

async function person(opts, run, what) {
  if (opts.how === 'chat') return 'chat';
  if (!process.stdin.isTTY) throw new Refused(`${what} needs a person at a terminal. If they approved in this chat, add --how chat`);
  const rl = readline.createInterface({ input: process.stdin, output: process.stderr });
  try {
    if ((await rl.question(`Type ${run} to ${what}: `)).trim() !== run) throw new Refused('not confirmed');
  } finally {
    rl.close();
  }
  return 'terminal';
}

function saveContract(where, state, brief) {
  const file = path.join(where.main, '.planning', 'factory', state.run, 'contract.md');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  writeAtomic(file, render(state, brief));
  return path.relative(where.main, file);
}

async function preflight(where, state) {
  const checks = [];
  const add = (name, ok, note) => checks.push({ name, ok, note });
  let now;
  try {
    now = current(where.main, state.brief);
    add('brief and config', true, state.contract.signed && now.hash !== state.contract.hash ? 'changed since the contract was signed' : 'readable');
  } catch (e) {
    add('brief and config', false, e.message);
  }
  add('base branch', hasRef(state.base, where.main), state.base);
  let ignored = true;
  try {
    git(['check-ignore', '-q', '.planning/evidence/ST-001/plan.md'], where.main);
  } catch (e) {
    if (!/^git check-ignore failed/.test(e.message)) throw e; // It fails when the path is not ignored.
    ignored = false;
  }
  add('evidence', !ignored, ignored ? '.planning/ is ignored by git, but plans and reviews are committed there; take it out of .gitignore' : 'can be committed');
  try {
    const found = now && now.config.checks !== 'detect' ? now.config.checks : detectChecks(where.main);
    add('checks', true, found.join(', ') || 'none found; the first story has to set up tests');
  } catch (e) {
    add('checks', false, e.message);
  }
  try {
    // Stories from a file need no tracker, but one that was asked for has to work.
    if (tracked(state) || state.config.tracker.kind !== 'markdown') {
      const tracker = Tracking.openTracker(where, state.config);
      await tracker.list();
      if (tracker.away) throw new Error(tracker.away);
    }
    add('tracker', true, state.config.tracker.kind === 'kete' ? 'kete is not available yet; using the markdown files' : state.config.tracker.kind);
  } catch (e) {
    add('tracker', false, e.message);
  }
  try {
    const backlog = await backlogCheck(where, state);
    if (backlog) add('backlog', backlog.ok, backlog.note);
  } catch (e) {
    add('backlog', false, e.message);
  }
  return { ok: checks.every((c) => c.ok), checks };
}

const COMMANDS = {
  async sign({ store, where, opts }) {
    const { state } = store.load();
    const { text, config, hash } = current(where.main, state.brief);
    const checks = config.checks === 'detect' ? detectChecks(where.main) : config.checks;
    // Show the person what they are signing, then sign exactly that.
    const draft = { ...state, config, checks, contract: { hash, signed: false } };
    if (!opts.how) process.stderr.write(`${render(draft, text)}\n`);
    const how = await person(opts, state.run, 'sign this contract');
    const signed = store.transact(() => [{ type: 'signed', by: 'person', contract: hash, config, checks, how }]).state;
    return { run: state.run, how, contract: hash.slice(0, 12), file: saveContract(where, signed, text) };
  },

  async import({ store, where, args: [file], opts }) {
    const stories = await backlogStories(store, where, file, opts.story);
    const { state } = store.transact(() => [{ type: 'imported', by: 'engine', stories }]);
    saveContract(where, state, current(where.main, state.brief).text);
    return { stories: Object.keys(state.stories).length, signed: state.contract.signed };
  },

  // Fix stories need no new signature, so the report and the decisions name them.
  async fix({ store, where, args: [target, file], opts }) {
    if (!target || (!file && !opts.story)) throw new Usage('fix needs an epic or "release", and the stories: a file, or --story with ids from the tracker');
    const stories = await backlogStories(store, where, file, opts.story);
    const { state } = store.transact(() => [
      { type: 'fixed', by: 'agent', target, stories },
      { type: 'decided', by: 'engine', text: `Added ${stories.map((s) => `${s.id} ${s.title}`).join(', ')} to repair what the ${target} check found` },
    ]);
    saveContract(where, state, current(where.main, state.brief).text);
    return { target, added: stories.map((s) => s.id) };
  },

  candidate: ({ store, where }) => Gates.candidate({ where, state: store.load().state }),

  'unlock-tests'({ store, args: [story], opts }) {
    return view(store.transact(() => [{ type: 'unlocked', by: 'agent', story, owner: opts.owner, reason: opts.reason }]).state, story);
  },

  reconcile: ({ store, where }) => reconcile(store, where),
  async publish({ store, where, args }) {
    const { state } = store.load();
    const { wiki, tracker } = state.config;
    if (!args.length) throw new Usage('publish needs at least one Markdown file');
    if (wiki.kind === 'none') throw new Refused('the contract names no wiki');
    if (!state.contract.signed) throw new Refused('the contract is not signed');
    const files = args.map((f) => {
      const file = fs.realpathSync(path.resolve(where.main, f));
      const rel = path.relative(where.main, file).split(path.sep).join('/');
      if (rel.startsWith('..') || path.isAbsolute(rel) || !/\.md$/i.test(rel)) throw new Usage(`${f} is not a Markdown file in this repository`);
      return { rel, text: fs.readFileSync(file, 'utf8') };
    });
    const slash = wiki.kind === 'azure-wiki' && wiki.space ? wiki.space.indexOf('/') : -1;
    const pages = [];
    try {
      const target = require(path.join(Tracking.SIBLING, 'wiki.js')).openWiki({ kind: wiki.kind, space: wiki.space && wiki.space.slice(slash + 1), project: slash > 0 ? wiki.space.slice(0, slash) : tracker.project });
      const top = await target.put(`Factory run ${state.run}`, `What the factory run "${state.run}" was asked to build, and what it built.`, state.brief);
      pages.push(top.url);
      const titles = new Set();
      for (const { rel, text } of files) {
        const heading = (/^# +(.+)$/m.exec(text) || [])[1] || rel;
        const title = titles.has(heading) ? `${heading} (${rel})` : heading;
        titles.add(title);
        pages.push((await target.put(`${state.run}: ${title}`, text, rel, top.id)).url);
      }
    } catch (e) {
      throw new Refused(`wiki: ${e.message}${pages.length ? ` (written before that: ${pages.join(', ')})` : ''}`);
    }
    return { pages };
  },

  preflight: ({ store, where }) => preflight(where, store.load().state),

  next({ store, where, opts }) {
    const { state } = store.load();
    if (state.contract.signed && current(where.main, state.brief).hash !== state.contract.hash) return { action: 'stop', reason: 'unsigned' };
    return next(state, { now: Date.now(), owner: opts.owner });
  },

  async claim({ store, where, args: [story], opts }) {
    // A person may have changed or cancelled stories since the last one.
    await reconcile(store, where);
    Gates.requireIntegrated(where, store.load().state);
    const { state } = store.transact((s) => [{ type: 'claimed', by: 'agent', story, owner: opts.owner, contract: current(where.main, s.brief).hash }]);
    return { ...view(state, story), ...Gates.openWorktree({ store, where, state, story: state.stories[story] }) };
  },

  worktree: (ctx) => Gates.openWorktree({ ...ctx, ...active(ctx) }),

  'lock-tests'(ctx) {
    const { args: [story, ...files], opts } = ctx;
    if (!files.length || !opts.command || !opts.command.length) throw new Usage('lock-tests needs a story, the test files, and -- followed by the command that runs them');
    return view(Gates.lockTests({ store: ctx.store, ...active(ctx), files, command: opts.command, owner: opts.owner, reason: opts.reason, setup: opts.setup }), story);
  },

  async gate(ctx) {
    const { args: [id, gate], opts } = ctx;
    const { state } = ctx.store.load();
    if (id && !Object.hasOwn(state.stories, id) && isTarget(state, id)) return gateWhole(ctx, state, id, gate);
    const engine = ['checks', 'integration'].includes(gate);
    if (engine && opts.result) throw new Usage(`the engine runs this gate itself; leave out --result`);
    if (gate === 'integration') throw new Usage('the integration gate is part of "integrate"');
    if (!engine && !['pass', 'fail'].includes(opts.result)) throw new Usage('--result is pass or fail');
    const run = { store: ctx.store, ...active(ctx), owner: opts.owner };
    return engine ? Gates.checksGate(run) : Gates.reviewGate({ ...run, gate, result: opts.result, evidence: opts.evidence });
  },

  async integrate(ctx) {
    const { store, where, opts } = ctx;
    await reconcile(store, where);
    const { status, contract: { signed, hash } } = store.load().state;
    if (status !== 'running') throw new Refused(`the run is ${status}`);
    const contractNow = () => current(where.main, store.load().state.brief).hash;
    // Say so before the checks run for nothing; the engine looks again when it records the result.
    if (!signed || contractNow() !== hash) throw new Refused('the contract no longer covers this work; a person must sign again');
    return Gates.integrate({ store, where, ...active(ctx), owner: opts.owner, contractNow });
  },

  async story({ store, where, args: [id] }) {
    const { state, events } = store.load();
    if (!id || !Object.hasOwn(state.stories, id)) throw new Refused(`no story ${id}`);
    const { key, title, epic, state: at, attempt, rounds, sessions = 0, requirements, dependsOn, gates, locks } = state.stories[id];
    const tracker = key ? Tracking.openTracker(where, state.config) : null;
    const item = tracker && (await tracker.list()).find((i) => i.key === key);
    const { description, acceptanceCriteria, outOfScope } = item || {};
    const worktree = ACTIVE.includes(at) ? Gates.worktreeOf(where, state, state.stories[id]) : null;
    // The reviews that hold for the code as it is now.
    const tree = at === 'reviewing' && fs.existsSync(worktree) ? Gates.codeTree(worktree) : null;
    return {
      run: state.run, story: id, title, epic, state: at, attempt, rounds, sessions, requirements, dependsOn, description, acceptanceCriteria, outOfScope,
      worktree, passed: tree ? REVIEWS.filter((g) => passed(state.stories[id], g, tree)) : [],
      integration: Gates.integrationBranch(state), checks: state.checks, gates, locks,
      // Why it stopped or went back before, and what a person answered. A new attempt must not repeat either.
      history: events.filter((e) => e.story === id && e.reason).map((e) => ({ by: e.by, to: e.to || e.type, reason: e.reason })),
      comments: tracker && item ? await tracker.comments(key) : [],
    };
  },

  // Outside the repository, so it is never in the builder's folder. An agent that looks for it can still read it.
  holdout({ store, where }) {
    const dir = holdoutDir(where, store.load().state);
    fs.mkdirSync(dir, { recursive: true });
    return { holdout: dir };
  },

  heartbeat({ store, args: [story], opts }) {
    return view(store.transact(() => [{ type: 'heartbeat', by: 'agent', story, owner: opts.owner }]).state, story);
  },

  advance(ctx) {
    const { store, args: [story, to], opts } = ctx;
    if (!to) throw new Usage('advance needs a story and a state');
    if (to === 'integrated') throw new Refused(`${story} cannot become integrated this way; run integrate ${story}`);
    let tree;
    if (to === 'reviewing') {
      const { dir } = active(ctx);
      Gates.requireClean(dir);
      tree = Gates.codeTree(dir);
    }
    if (to !== 'planned' || !opts.files) return view(move(store, { by: 'agent', story, to, tree, owner: opts.owner, reason: opts.reason }), story);
    const files = opts.files.split(',').map((f) => f.trim().replace(/^\.\//, '')).filter(Boolean);
    const wrong = files.find((f) => /[*?\\]|^\/|^[A-Za-z]:|(?:^|\/)\.\.(?:\/|$)/.test(f));
    if (wrong) throw new Usage(`"${wrong}": name files from the root of the repository, or a folder with a / at the end`);
    let other;
    const { state } = store.transact((s) => {
      const taken = holder(s, story, files);
      other = Object.hasOwn(s.stories, story) && s.stories[story].state === 'claimed' && taken ? taken.id : null;
      return [other ? { type: 'waiting', by: 'engine', story, owner: opts.owner, files, reason: `waits for ${other}, which changes the same files` } : { type: 'moved', by: 'agent', story, to, owner: opts.owner, reason: opts.reason, files }];
    });
    return { ...view(state, story), ...(other ? { waitsFor: other } : {}) };
  },

  async park({ store, args: [story], opts }) {
    if (isWhole(store, story)) return whole(store, { type: 'shelved', by: 'agent', target: story, reason: opts.reason });
    // Without the claim's owner this is a person stopping a story someone else holds.
    const how = opts.owner ? undefined : await person(opts, store.load().state.run, `park ${story}`);
    return view(move(store, { by: how ? 'person' : 'agent', how, story, to: 'parked', owner: opts.owner, reason: opts.reason }), story);
  },

  async answer({ store, args: [story], opts }) {
    const how = await person(opts, store.load().state.run, `put ${story} back to ready`);
    if (isWhole(store, story)) return whole(store, { type: 'reopened', by: 'person', how, target: story, reason: opts.reason });
    return view(move(store, { by: 'person', how, story, to: 'ready', reason: opts.reason }), story);
  },

  decide({ store, args: [text], opts }) {
    return { decisions: store.transact(() => [{ type: 'decided', by: 'agent', text, story: opts.story }]).state.decisions.length };
  },

  session({ store, opts }) {
    const { sessions, usd } = store.transact(() => [{ type: 'session', by: 'engine', usd: Number(opts.usd || 0), story: opts.story }]).state;
    return { sessions, usd };
  },

  status({ store }) {
    const { state } = store.load();
    const now = Date.now();
    const count = {};
    for (const s of Object.values(state.stories)) count[s.state] = (count[s.state] || 0) + 1;
    const { sessions, usd, startedAt } = state;
    return { run: state.run, status: state.status, signed: state.contract.signed, count, sessions, usd, startedAt, spent: startedAt === null ? null : spent(state, now), stories: state.stories, judged: state.judged, decisions: state.decisions };
  },

  pause: ({ store }) => runTo(store, 'paused'),
  stop: ({ store }) => runTo(store, 'stopped'),
  async resume({ store, opts }) {
    const how = await person(opts, store.load().state.run, 'resume the run');
    return runTo(store, 'running', { by: 'person', how });
  },

  report({ store, where }) {
    const { state } = store.load();
    const dir = path.join(where.main, '.planning', 'factory', state.run);
    fs.mkdirSync(dir, { recursive: true });
    writeAtomic(path.join(dir, 'report.md'), report(state, Date.now()));
    writeAtomic(path.join(dir, 'decisions.md'), `# Decided without you\n\n${decisions(state).join('\n') || '- nothing'}\n`);
    writeAtomic(path.join(dir, 'state.json'), `${JSON.stringify(state, null, 2)}\n`);
    fs.copyFileSync(path.join(store.dir, 'events.jsonl'), path.join(dir, 'events.jsonl'));
    return { complete: wholePassed(state, RELEASE), report: path.relative(where.main, path.join(dir, 'report.md')) };
  },

  rebuild({ store }) {
    const { events, cut } = store.rebuild();
    return { events: events.length, cutBytes: cut };
  },
};

function holdoutDir(where, { run }) {
  const id = `${run}-${crypto.createHash('sha256').update(where.runs).digest('hex').slice(0, 8)}`;
  return path.join(process.env.KETE_LOOM_STATE_DIR || path.join(os.homedir(), '.kete-loom'), 'factory', id, 'holdout');
}

// Stories from a file, or the open ones in the tracker; `ids` picks some of them.
async function backlogStories(store, where, file, ids) {
  const before = store.load().state;
  const stories = file ? JSON.parse(fs.readFileSync(file, 'utf8')) : Tracking.wanted(await Tracking.openTracker(where, before.config).list(), before);
  if (!Array.isArray(stories)) throw new Usage('the file must hold a list of stories');
  if (!stories.length) throw new Refused('the backlog is empty');
  if (!ids) return stories;
  const only = ids.split(',').map((x) => x.trim());
  const missing = only.filter((id) => !stories.some((s) => s.id === id));
  if (missing.length) throw new Refused(`not an open story in the backlog: ${missing.join(', ')}`);
  return stories.filter((s) => only.includes(s.id));
}

// An epic or the release, not a story.
const isWhole = (store, id) => {
  const { state } = store.load();
  return Boolean(id) && !Object.hasOwn(state.stories, id) && isTarget(state, id);
};
function whole(store, event) {
  const { rounds, parked } = store.transact(() => [event]).state.judged[event.target];
  return { target: event.target, rounds, parked };
}

async function gateWhole({ store, where, opts }, state, target, gate) {
  const contract = current(where.main, state.brief).hash;
  if (gate === 'clean-clone') {
    if (opts.result) throw new Usage('the engine runs this gate itself; leave out --result');
    if (target !== RELEASE) throw new Usage('clean-clone is a gate of the release');
    return Gates.cleanClone({ store, where, state, contract });
  }
  if (!['pass', 'fail'].includes(opts.result)) throw new Usage('--result is pass or fail');
  const expected = gate === 'product' ? await expectedRows(where, state, target) : [];
  return Gates.judgeWhole({ store, where, state, target, gate, expected, contract, result: opts.result, evidence: opts.evidence, reason: opts.reason });
}

// Every criterion and every holdout scenario of the stories that are in.
async function expectedRows(where, state, target) {
  const items = tracked(state) ? await Tracking.openTracker(where, state.config).list() : [];
  return finishedIn(state, target).flatMap((id) => {
    const item = items.find((i) => i.key === state.stories[id].key);
    const criteria = item ? item.acceptanceCriteria.length : 1;
    const file = path.join(holdoutDir(where, state), `${id}.md`);
    const hidden = fs.existsSync(file) ? [...fs.readFileSync(file, 'utf8').matchAll(/^## (H\d+)\b/gm)].map((m) => m[1]) : [];
    return [...Array.from({ length: criteria }, (_, i) => `AC${i + 1}`), ...hidden].map((x) => `${id} ${x}`);
  });
}

const tracked = (state) => Object.values(state.stories).some((s) => s.key);

// Every must and should requirement needs a story. Without a requirements file there is nothing to compare.
async function backlogCheck(where, state) {
  const file = path.join(where.main, '.planning', 'REQUIREMENTS.md');
  if (!tracked(state) || !fs.existsSync(file)) return null;
  const { coverage } = require(path.join(Tracking.SIBLING, 'coverage.js'));
  const { problems, assumed } = coverage(fs.readFileSync(file, 'utf8'), await Tracking.openTracker(where, state.config).list());
  return { ok: !problems.length, note: problems.join('; ') || `every must and should requirement has a story${assumed.length ? `; assumed: ${assumed.join(', ')}` : ''}` };
}

async function reconcile(store, where) {
  const { state } = store.load();
  if (!tracked(state)) return { tracker: 'none; the stories came from a file' };
  const tracker = Tracking.openTracker(where, state.config);
  const items = await tracker.list();
  let found;
  const after = store.transact((s) => {
    found = Tracking.pull(s, items);
    return found.events;
  });
  if (found.report.changed.length) saveContract(where, after.state, current(where.main, state.brief).text);
  return { tracker: tracker.name, ...(tracker.away ? { warning: `${tracker.away}; using the stories as they were last read` } : {}), signed: after.state.contract.signed, ...found.report };
}

// The story in the arguments, with the folder it is built in.
function active({ store, where, args: [id] }) {
  const { state } = store.load();
  if (!id || !Object.hasOwn(state.stories, id)) throw new Refused(`no story ${id}`);
  const story = state.stories[id];
  if (!ACTIVE.includes(story.state)) throw new Refused(`${id} is ${story.state}, not in progress`);
  return { state, story, dir: Gates.worktreeOf(where, state, story) };
}

const runTo = (store, to, extra = { by: 'agent' }) => ({ status: store.transact(() => [{ type: 'run', to, ...extra }]).state.status });

// Moves a story and records what follows by itself (a failed story is retried or parked) in the same write.
function move(store, event) {
  return store.transact((s) => {
    const moved = { type: 'moved', at: Date.now(), ...event };
    return [moved, ...settle(apply(s, moved)).map((e) => ({ ...e, by: 'engine' }))];
  }).state;
}

function view(state, id) {
  const { state: at, attempt, rounds, reason, lease } = state.stories[id];
  return { story: id, state: at, attempt, rounds, reason, until: lease && new Date(lease.until).toISOString() };
}

function init({ where, args: [brief], opts }) {
  if (!brief) throw new Usage('init needs the path of the brief');
  const file = path.resolve(brief);
  if (!fs.existsSync(file)) throw new Usage(`no brief at ${file}`);
  // One folder can have several names: links, and short names such as RUNNER~1 on Windows. Compare the real ones.
  const real = fs.realpathSync.native(file);
  const rel = path.relative(where.main, real).split(path.sep).join('/');
  if (rel.startsWith('..') || path.isAbsolute(rel) || !fs.statSync(real).isFile()) throw new Usage(`the brief must be a file inside ${where.main}`);
  const run = opts.run || `${new Date().toISOString().slice(0, 10)}-${path.basename(rel, path.extname(rel)).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}`.slice(0, 41);
  const { text, config, hash } = current(where.main, rel);
  if (!hasRef(config.git.base, where.main)) throw new Usage(`the base branch ${config.git.base} does not exist; set git.base in .planning/factory.json`);
  const store = openStore(path.join(where.runs, run));
  const { state } = store.transact(() => [{ type: 'init', by: 'engine', run, base: config.git.base, brief: rel, config, contract: hash }]);
  return { run, contract: saveContract(where, state, text) };
}

function print(out, json) {
  if (json) return console.log(JSON.stringify(out));
  for (const [k, v] of Object.entries(out)) {
    if (k === 'stories' && typeof v === 'object') for (const s of Object.values(v)) console.log(`  ${s.id}  ${s.state.padEnd(12)} ${s.title}${s.reason ? `  (${s.reason})` : ''}`);
    else if (k === 'checks') for (const c of v) console.log(`  ${c.ok ? 'ok  ' : 'FAIL'} ${c.name}: ${c.note}`);
    else if (v !== null && v !== undefined) console.log(`${k}: ${typeof v === 'object' ? JSON.stringify(v) : v}`);
  }
}

async function main(argv) {
  const { command, args, opts } = parse(argv);
  if (command === 'help') return console.log(USAGE);
  if (command !== 'init' && !Object.hasOwn(COMMANDS, command || '')) throw new Usage(command ? `unknown command "${command}"` : 'no command given');
  try {
    const where = locate(process.cwd());
    const store = command === 'init' ? null : openRun(where, opts, command);
    let out;
    let warning;
    try {
      out = store ? await COMMANDS[command]({ store, where, args, opts }) : init({ where, args, opts });
    } finally {
      // Also after a refusal: a refused claim may have parked a story a person cancelled.
      if (SHOWN.includes(command)) {
        const { state } = store.load();
        if (tracked(state)) warning = await Tracking.push(Tracking.openTracker(where, state.config), () => store.load().state);
      }
    }
    if (warning) {
      if (opts.json) out.warning = warning;
      else console.error(`warning: ${warning}`);
    }
    print(out, opts.json);
    if (out.ok === false) process.exitCode = 1;
  } catch (e) {
    if (!(e instanceof Refused)) throw e;
    if (opts.json) print({ refused: e.message }, true);
    else console.error(`refused: ${e.message}`);
    process.exitCode = 1;
  }
}

if (require.main === module) {
  main(process.argv.slice(2)).catch((e) => {
    console.error(`factory: ${e.message}${e instanceof Usage ? '\nRun "factory.js help" for the commands.' : ''}`);
    process.exitCode = 2;
  });
}

module.exports = { main };
