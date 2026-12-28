'use strict';

// The rules of a factory run as pure functions: apply(state, event) gives the next state or throws Refused,
// next(state) says what to do. No clock, files or git here, so every rule can be tested without them.

// Which states a story may go to from each state. apply() adds the conditions.
const MOVES = {
  backlog: ['ready', 'needs_info', 'parked'],
  needs_info: ['ready', 'parked'],
  ready: ['claimed', 'needs_info', 'parked'],
  claimed: ['planned', 'parked', 'failed'],
  planned: ['tests_locked', 'claimed', 'parked', 'failed'],
  tests_locked: ['building', 'claimed', 'parked', 'failed'],
  building: ['verifying', 'tests_locked', 'claimed', 'parked', 'failed'],
  verifying: ['reviewing', 'building', 'tests_locked', 'claimed', 'parked', 'failed'],
  reviewing: ['integrated', 'building', 'tests_locked', 'claimed', 'parked', 'failed'],
  integrated: ['released'],
  released: [],
  parked: ['ready'],
  failed: ['ready', 'parked'],
};
const STATES = Object.keys(MOVES);
const ACTIVE = ['claimed', 'planned', 'tests_locked', 'building', 'verifying', 'reviewing'];
const FINISHED = ['integrated', 'released'];
// Extra for a story: its code is reviewed with its epic, and security with the release. Runs of 0.12.0 have all three.
const REVIEWS = ['spec-review', 'quality-review', 'security-review'];
// The state in which each gate is judged.
const GATES = { plan: 'claimed', checks: 'verifying', integration: 'reviewing', ...Object.fromEntries(REVIEWS.map((g) => [g, 'reviewing'])) };
// Judged as a whole on the integrated code, once their stories are in: each epic by using the product, then the release.
const RELEASE = 'release';
const RELEASE_GATES = ['clean-clone', 'product', 'security', 'docs'];
const PRIORITIES = ['must', 'should', 'could'];
const RUN_MOVES = { draft: ['stopped'], running: ['paused', 'stopped'], paused: ['running', 'stopped'], stopped: [] };
const ID = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;

class Refused extends Error {
  constructor(message) {
    super(message);
    this.name = 'Refused';
  }
}
const need = (ok, message) => {
  if (!ok) throw new Refused(message);
};

// The part of the budget that is used up, or null.
function spent(s, now) {
  const { hours, sessions, spendUsd } = s.config.budget;
  const pausedNow = s.pausedAt === null ? 0 : now - s.pausedAt;
  if (hours && now - s.startedAt - s.pausedMs - pausedNow >= hours * 3600000) return `${hours} hours`;
  if (sessions && s.sessions >= sessions) return `${sessions} sessions`;
  if (spendUsd && s.usd >= spendUsd) return `$${spendUsd}`;
  // A session that starts with less than one usually costs is paid for and cut off before it is done.
  if (spendUsd && s.sessions && s.usd + s.usd / s.sessions > spendUsd) return `$${spendUsd}, but for less than one more session costs`;
  return null;
}

const depsMet = (s, story) => story.dependsOn.every((d) => FINISHED.includes(s.stories[d].state));
const activeStories = (s) => Object.values(s.stories).filter((x) => ACTIVE.includes(x.state));
const passed = (story, gate, tree) => {
  const g = story.gates[gate];
  return Boolean(g && g.result === 'pass' && (tree === undefined || (tree && g.tree === tree)));
};

// Files that only one story may change at a time although the paths differ: a package manifest and its lockfile, and
// the migrations of one folder, which are numbered in order.
const MANIFEST = /^(?:package(?:-lock)?\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|composer\.(?:json|lock)|gemfile(?:\.lock)?|cargo\.(?:toml|lock)|go\.(?:mod|sum)|pyproject\.toml|poetry\.lock|uv\.lock|requirements[\w.-]*\.txt|pubspec\.(?:yaml|lock))$/;
function resource(file) {
  const path = file.toLowerCase();
  const migrations = /^(?:.*\/)?migrations?\//.exec(path);
  if (migrations) return migrations[0];
  const at = path.lastIndexOf('/') + 1;
  return MANIFEST.test(path.slice(at)) ? `${path.slice(0, at)}<dependencies>` : path;
}
// A path that ends in / stands for everything below it.
const meet = (a, b) => a === b || (a.endsWith('/') && b.startsWith(a)) || (b.endsWith('/') && a.startsWith(b));
// The story in progress that holds one of these files, if any.
const holder = (s, id, files) => activeStories(s).find((x) => x.id !== id && (x.files || []).some((f) => (files || []).some((g) => meet(resource(f), resource(g)))));

const epicOf = (story) => story.epic || 'NO-EPIC';
const epicsOf = (s) => [...new Set(Object.values(s.stories).map(epicOf))];
const isTarget = (s, id) => id === RELEASE || epicsOf(s).includes(id);
const storiesOf = (s, target) => Object.values(s.stories).filter((x) => target === RELEASE || epicOf(x) === target);
const finishedIn = (s, target) => storiesOf(s, target).filter((x) => FINISHED.includes(x.state)).map((x) => x.id);
const EPIC_GATES = ['product', 'review'];
const gatesOf = (target) => (target === RELEASE ? RELEASE_GATES : EPIC_GATES);

// A story that cannot go on without a person, by itself or because of what it depends on.
const stuck = (s, x) => ['parked', 'needs_info'].includes(x.state) || (['backlog', 'ready'].includes(x.state) && x.dependsOn.some((d) => stuck(s, s.stories[d])));
// Everything that can still be built is built. Only stories that are not a must may be missing.
const settled = (s, target) => finishedIn(s, target).length > 0 && storiesOf(s, target).every((x) => FINISHED.includes(x.state) || (x.priority !== 'must' && stuck(s, x)));
// A verdict counts for the stories that were in when it was given. A story added later needs a new one.
const covers = (s, target, gate) => Boolean(gate) && gate.stories.join() === finishedIn(s, target).join();
// The verdict that counts for a gate now, if any. Two are taken over instead of asked for again: when one epic holds
// everything that is in, its product verdict on the same code is the release's too, and an epic whose stories were all
// reviewed one by one needs no review as a whole.
function verdictOn(s, target, gate) {
  const gates = s.judged[target] ? s.judged[target].gates : {};
  if (covers(s, target, gates[gate])) return gates[gate];
  if (gate === 'review') return finishedIn(s, target).every((id) => ['spec-review', 'quality-review'].every((g) => passed(s.stories[id], g, s.stories[id].gates.integration.tree))) ? { result: 'pass' } : null;
  if (target !== RELEASE || gate !== 'product') return null;
  const epic = epicsOf(s).map((id) => s.judged[id] && s.judged[id].gates.product).find((g) => covers(s, RELEASE, g));
  return epic && Object.values(gates).every((g) => g.tree === epic.tree) ? epic : null;
}
const wholePassed = (s, target) => {
  const w = s.judged[target];
  return Boolean(w && !w.parked && gatesOf(target).every((g) => (verdictOn(s, target, g) || {}).result === 'pass'));
};
const judgeable = (s, target) => settled(s, target) && (target !== RELEASE || epicsOf(s).every((id) => !finishedIn(s, id).length || wholePassed(s, id)));

// The epic or release that has to be judged now, or whose failures need fix stories.
function nextWhole(s) {
  const target = [...epicsOf(s), RELEASE].find((t) => judgeable(s, t) && !wholePassed(s, t) && !(s.judged[t] && s.judged[t].parked));
  if (!target) return null;
  const failed = gatesOf(target).filter((g) => (verdictOn(s, target, g) || {}).result === 'fail');
  if (failed.length) return { action: 'fix', target, gates: failed };
  return { action: 'evaluate', target, gates: gatesOf(target).filter((g) => !verdictOn(s, target, g)) };
}

function needSigned(s, e) {
  need(s.contract.signed, 'the run contract is not signed');
  need(e.contract === s.contract.hash, 'the brief or config changed since it was signed; a person must sign again');
}

function checkGraph(stories) {
  const seen = {};
  const visit = (id, trail) => {
    need(seen[id] !== 'open', `stories depend on each other in a circle: ${[...trail, id].join(' -> ')}`);
    if (seen[id]) return;
    seen[id] = 'open';
    for (const d of stories[id].dependsOn) {
      need(Object.hasOwn(stories, d), `${id} depends on ${d}, which is not in the backlog`);
      visit(d, [...trail, id]);
    }
    seen[id] = 'done';
  };
  Object.keys(stories).forEach((id) => visit(id, []));
}

const HANDLERS = {
  imported(s, e) {
    for (const x of e.stories) {
      need(ID.test(x.id) && !['integration', RELEASE].includes(x.id), `"${x.id}" is not a valid story id`);
      need(x.epic !== RELEASE, `an epic cannot be called ${RELEASE}`);
      need(PRIORITIES.includes(x.priority), `${x.id}: priority must be one of ${PRIORITIES.join(', ')}`);
      need(['S', 'M'].includes(x.size), `${x.id}: size must be S or M; split anything larger`);
      need(['backlog', 'ready', 'needs_info'].includes(x.state), `${x.id}: a story cannot be imported as ${x.state}`);
      const { id, key = null, title, epic, priority, size, requirements = [], dependsOn = [], spec } = x;
      const fields = { id, key, title, epic, priority, size, requirements, dependsOn, spec };
      const old = Object.hasOwn(s.stories, id) ? s.stories[id] : null;
      const changed = !old || old.spec !== spec || JSON.stringify(old.dependsOn) !== JSON.stringify(dependsOn) || old.priority !== priority || old.size !== size;
      // The signature covers what must be built, so a new or changed must needs a new one.
      if (changed && (priority === 'must' || (old && old.priority === 'must'))) s.contract.signed = false;
      if (!old) s.stories[id] = { ...fields, state: x.state, reason: x.reason || null, attempt: 0, tries: 0, rounds: 0, replans: 0, gates: {}, locks: null, lease: null, commit: null };
      else if (changed) {
        need(!ACTIVE.includes(old.state) && !FINISHED.includes(old.state), `${id} changed while it is ${old.state}; park it first, or add a new story`);
        Object.assign(old, fields);
        // Once signed, only a person makes an unclear story ready. An edit can always make a ready one unclear.
        if (['backlog', 'needs_info', 'ready'].includes(old.state) && (s.status === 'draft' || x.state !== 'ready')) Object.assign(old, { state: x.state, reason: x.reason || null });
      }
    }
    checkGraph(s.stories);
  },

  // Stories that repair what an epic or release check found. They stay inside the signed scope, so no new signature.
  fixed(s, e) {
    const w = s.judged[e.target];
    need(w && Object.values(w.gates).some((g) => g.result === 'fail'), `${e.target} has no failed check to fix`);
    need(s.contract.signed, 'the run contract is not signed');
    need(e.stories.length, 'name the stories that fix it');
    for (const x of e.stories) {
      need(!Object.hasOwn(s.stories, x.id), `${x.id} is already in the run`);
      need(e.target === RELEASE ? epicsOf(s).includes(epicOf(x)) : epicOf(x) === e.target, `${x.id} belongs to ${epicOf(x)}; a fix for ${e.target} stays in ${e.target === RELEASE ? 'an epic of this run' : 'that epic'}`);
    }
    HANDLERS.imported(s, e);
    s.contract.signed = true;
    for (const x of e.stories) s.stories[x.id].fixes = e.target;
  },

  judged(s, e) {
    const { target, gate, result, tree, commit, evidence, by, at, reason = null } = e;
    need(isTarget(s, target), `no epic ${target}`);
    need(gatesOf(target).includes(gate), `the gates of ${target} are ${gatesOf(target).join(', ')}`);
    need(['pass', 'fail'].includes(result), 'a gate result is pass or fail');
    need(s.status === 'running', `the run is ${s.status}`);
    needSigned(s, e);
    need(judgeable(s, target), target === RELEASE ? 'the release is judged when every must story is integrated and every epic has passed' : `${target} is judged when its stories are integrated`);
    need(tree, 'a verdict needs the id of the code it judged');
    need(result === 'pass' || reason, 'say what failed');
    const w = (s.judged[target] ||= { rounds: 0, parked: null, gates: {} });
    need(!w.parked, `${target} is parked: ${w.parked}`);
    // Verdicts on other code are history.
    w.gates = Object.fromEntries(Object.entries(w.gates).filter(([, g]) => g.tree === tree));
    const before = w.gates[gate];
    need(by === 'engine' || result === 'fail' || !before || before.result === 'pass', `${target} failed on this code; asking again does not change it. Fix it, or let a person answer`);
    if (result === 'fail' && !Object.values(w.gates).some((g) => g.result === 'fail')) w.rounds += 1;
    w.gates[gate] = { result, tree, commit, evidence, by, at, reason, stories: finishedIn(s, target) };
    if (result === 'fail' && w.rounds >= s.config.caps.epicRounds) w.parked = `still failing after ${w.rounds} rounds: ${reason}`;
  },

  shelved(s, e) {
    need(isTarget(s, e.target), `no epic ${e.target}`);
    need(e.reason, `say why ${e.target} is parked`);
    (s.judged[e.target] ||= { rounds: 0, parked: null, gates: {} }).parked = e.reason;
  },

  reopened(s, e) {
    need(e.by === 'person', 'a person has to answer first');
    need(s.judged[e.target] && s.judged[e.target].parked, `${e.target} is not parked`);
    s.judged[e.target] = { rounds: 0, parked: null, gates: {} };
  },

  signed(s, e) {
    need(s.status !== 'stopped', 'the run is stopped');
    need(e.contract, 'nothing to sign');
    s.contract = { hash: e.contract, signed: true, how: e.how, at: e.at };
    s.config = e.config;
    if (e.checks) s.checks = e.checks;
    s.streak = { key: null, stories: [] };
    if (s.status === 'draft') Object.assign(s, { status: 'running', startedAt: e.at });
  },

  run(s, e) {
    need(RUN_MOVES[s.status].includes(e.to), `the run is ${s.status}; it cannot become ${e.to}`);
    if (e.to === 'paused') s.pausedAt = e.at;
    else if (s.pausedAt !== null) {
      s.pausedMs += e.at - s.pausedAt;
      s.pausedAt = null;
    }
    if (e.to === 'running') s.streak = { key: null, stories: [] };
    s.status = e.to;
  },

  checks(s, e) {
    need(!s.checks.length, 'the checks are part of the contract; change factory.json and sign again');
    s.checks = e.checks;
  },

  // Something the factory chose by itself and a person can undo.
  decided(s, e) {
    need(e.text, 'say what was decided and how to undo it');
    s.decisions.push({ text: e.text, story: e.story || null, at: e.at });
  },

  session(s, e) {
    s.sessions += 1;
    s.usd += e.usd || 0;
    if (e.story) {
      need(Object.hasOwn(s.stories, e.story), `no story ${e.story}`);
      s.stories[e.story].sessions = (s.stories[e.story].sessions || 0) + 1;
    }
  },

  claimed(s, e, story) {
    needSigned(s, e);
    need(s.status === 'running', `the run is ${s.status}`);
    need(e.owner, 'a claim needs an owner');
    const over = spent(s, e.at);
    need(!over, `the budget is spent (${over})`);
    if (ACTIVE.includes(story.state)) {
      need(story.lease.until <= e.at, `${story.id} is held by ${story.lease.owner}`);
    } else {
      need(story.state === 'ready', `${story.id} is ${story.state}, not ready`);
      need(depsMet(s, story), `${story.id} depends on stories that are not integrated`);
      need(story.tries < s.config.caps.storyAttempts, `${story.id} has used its ${s.config.caps.storyAttempts} attempts`);
      // An abandoned story keeps its slot until someone takes it over.
      need(activeStories(s).length < s.config.parallel, `${s.config.parallel} already in progress`);
      const other = holder(s, story.id, story.files);
      need(!other, `${story.id} changes the same files as ${other && other.id}, which is in progress`);
      Object.assign(story, { state: 'claimed', reason: null, attempt: story.attempt + 1, tries: story.tries + 1, rounds: 0, replans: 0, gates: {}, locks: null });
    }
    story.lease = { owner: e.owner, until: 0 };
  },

  // The plan needs files another story is changing. It goes back in the line, which costs it no attempt, and is planned
  // again on the finished work.
  waiting(s, e, story) {
    need(story.state === 'claimed' && holder(s, story.id, e.files), `${story.id} has nothing to wait for`);
    Object.assign(story, { state: 'ready', files: e.files, tries: story.tries - 1, reason: e.reason });
  },

  heartbeat(s, e, story) {
    need(ACTIVE.includes(story.state), `${story.id} is ${story.state}, not in progress`);
  },

  gate(s, e, story) {
    need(Object.hasOwn(GATES, e.gate), `unknown gate "${e.gate}"`);
    need(['pass', 'fail'].includes(e.result), 'a gate result is pass or fail');
    need(story.state === GATES[e.gate], `the ${e.gate} gate is judged while ${GATES[e.gate]}; ${story.id} is ${story.state}`);
    need(e.gate === 'plan' || e.tree, `the ${e.gate} gate needs the id of the code it judged`);
    const { result, tree, commit, command, exit, evidence, by, at } = e;
    story.gates[e.gate] = { result, tree, commit, command, exit, evidence, by, at };
  },

  locked(s, e, story) {
    need(MOVES[story.state].includes('tests_locked'), `${story.id} is ${story.state}; tests are locked after the plan passes`);
    need(Object.keys(e.files || {}).length, 'no test files to lock');
    if (story.state !== 'planned') {
      need(e.reason, 'the tests are locked; changing them needs a reason');
      rework(s, story);
    }
    // Tests that pass before the code exists prove nothing. After a re-plan some may pass, so say why.
    need(e.exit !== 0 || e.reason, 'the acceptance tests already pass; they must fail before the code is written');
    const { files, command, exit, commit, reason = null, setup, at } = e;
    story.locks = { files, command, exit, commit, reason, ...(setup ? { setup } : {}), at };
    story.state = 'tests_locked';
  },

  // Lets the author of the tests correct them. The hashes still hold until the tests are locked again.
  unlocked(s, e, story) {
    need(story.locks && ACTIVE.includes(story.state), `${story.id} has no locked tests`);
    need(e.reason, 'say why the locked tests are wrong');
    story.locks.open = e.reason;
  },

  moved(s, e, story) {
    const from = story.state;
    const { to } = e;
    need(STATES.includes(to) && MOVES[from].includes(to), `${story.id} is ${from}; it cannot become ${to}`);
    need(to !== 'tests_locked', 'locking the tests moves the story there');
    if (['parked', 'failed', 'needs_info'].includes(to)) need(e.reason, `say why ${story.id} is ${to}`);
    if (to === 'planned') {
      need(passed(story, 'plan'), `${story.id}: the plan gate has not passed`);
      need(s.config.parallel === 1 || (e.files || []).length, `stories run in parallel here: name the files ${story.id} will change, with --files`);
      const other = holder(s, story.id, e.files);
      need(!other, `${story.id} changes the same files as ${other && other.id}, which is in progress`);
      if (e.files) story.files = e.files;
    }
    if (to === 'reviewing') need(passed(story, 'checks', e.tree), `${story.id}: the checks gate has not passed on this code`);
    if (to === 'integrated') {
      need(s.status === 'running', `the run is ${s.status}`);
      needSigned(s, e);
      for (const g of ['checks', 'integration']) need(passed(story, g, e.tree), `${story.id}: the ${g} gate has not passed on this code`);
      for (const g of REVIEWS) need(!story.gates[g] || story.gates[g].tree !== e.tree || story.gates[g].result === 'pass', `${story.id}: the ${g} gate failed on this code`);
      story.commit = e.commit;
      s.streak = { key: null, stories: [] };
    }
    if (to === 'building' && from !== 'tests_locked') rework(s, story);
    if (to === 'verifying') delete story.locks.open;
    if (to === 'claimed') {
      need(ACTIVE.includes(from), `claim ${story.id} instead`);
      need(story.replans < 1, `${story.id} was already re-planned once`);
      Object.assign(story, { replans: story.replans + 1, rounds: 0, gates: {}, locks: null });
    }
    if (to === 'released') need(e.by === 'person', 'only a person releases');
    if (to === 'ready' && from !== 'backlog') {
      if (from !== 'failed') need(e.by === 'person', `${story.id} is ${from}; a person has to answer first`);
      if (e.by === 'person') Object.assign(story, { tries: 0, sessions: 0 });
      need(story.tries < s.config.caps.storyAttempts, `${story.id} has used its ${s.config.caps.storyAttempts} attempts`);
    }
    // Several stories stopping for the same reason in a row point at the setup, not the stories.
    if (to === 'failed' || (to === 'parked' && from !== 'failed' && e.by !== 'person')) {
      const key = e.reason.toLowerCase().replace(/\d+/g, '#').trim();
      if (s.streak.key !== key) s.streak = { key, stories: [] };
      if (!s.streak.stories.includes(story.id)) s.streak.stories.push(story.id);
    }
    story.reason = e.reason || null;
    story.state = to;
  },
};

function rework(s, story) {
  const cap = s.config.caps.reviewRounds;
  need(story.rounds < cap, `${story.id} has used its ${cap} review rounds; re-plan it once, or mark it failed`);
  story.rounds += 1;
}

const STORY_EVENTS = ['claimed', 'waiting', 'heartbeat', 'gate', 'locked', 'unlocked', 'moved'];

function apply(state, e) {
  if (e.type === 'init') {
    need(!state, 'the run already exists');
    return {
      v: 1, run: e.run, base: e.base, brief: e.brief, status: 'draft', config: e.config, contract: { hash: e.contract, signed: false },
      startedAt: null, pausedAt: null, pausedMs: 0, sessions: 0, usd: 0, streak: { key: null, stories: [] }, checks: [], decisions: [], stories: {}, judged: {},
    };
  }
  need(state, 'there is no run yet');
  need(Object.hasOwn(HANDLERS, e.type), `unknown event "${e.type}"`);
  const s = structuredClone(state);
  if (!STORY_EVENTS.includes(e.type)) {
    HANDLERS[e.type](s, e);
    return s;
  }
  need(Object.hasOwn(s.stories, e.story), `no story ${e.story}`);
  const story = s.stories[e.story];
  const parkedByPerson = e.type === 'moved' && e.to === 'parked' && e.by === 'person';
  if (story.lease && e.type !== 'claimed' && !parkedByPerson) need(e.owner === story.lease.owner, `${story.id} is held by ${story.lease.owner}`);
  HANDLERS[e.type](s, e, story);
  // Every accepted step renews the lease.
  if (ACTIVE.includes(story.state)) story.lease.until = e.at + s.config.budget.storyMinutes * 60000;
  else story.lease = null;
  return s;
}

// What the engine does by itself: a failed story is tried again until its attempts are used, then parked.
function settle(s) {
  return Object.values(s.stories)
    .filter((x) => x.state === 'failed')
    .map((x) =>
      x.tries < s.config.caps.storyAttempts
        ? { type: 'moved', story: x.id, to: 'ready', reason: x.reason }
        : { type: 'moved', story: x.id, to: 'parked', reason: `failed ${x.tries} times; last: ${x.reason}` });
}

function next(s, { now, owner }) {
  const stop = (reason) => ({ action: 'stop', reason });
  const stories = Object.values(s.stories);
  if (!s.contract.signed) return stop('unsigned');
  if (s.status !== 'running') return stop(s.status);
  if (!stories.length) return stop('empty');
  if (wholePassed(s, RELEASE) && settled(s, RELEASE)) return stop('done');
  if (spent(s, now)) return stop('budget');
  if (s.streak.stories.length >= s.config.caps.sameError) return stop('same_failure');
  const active = activeStories(s);
  const mine = active.find((x) => x.lease.owner === owner);
  if (mine) return { action: 'continue', story: mine.id, state: mine.state };
  const abandoned = active.find((x) => x.lease.until <= now);
  if (abandoned) return { action: 'claim', story: abandoned.id, takeover: true };
  // Before the next epic starts, so it is not built on something broken.
  const whole = nextWhole(s);
  if (whole) return whole;
  const [best] = stories.filter((x) => x.state === 'ready' && depsMet(s, x) && !holder(s, x.id, x.files)).sort((a, b) => PRIORITIES.indexOf(a.priority) - PRIORITIES.indexOf(b.priority));
  if (best && active.length < s.config.parallel) return { action: 'claim', story: best.id };
  return active.length ? { action: 'wait' } : stop('parked_only');
}

module.exports = { holder, RELEASE, isTarget, finishedIn, epicsOf, verdictOn, wholePassed, STATES, MOVES, ACTIVE, FINISHED, GATES, REVIEWS, PRIORITIES, Refused, apply, passed, next, settle, spent };
