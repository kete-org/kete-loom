'use strict';

// The run's config and the contract a person signs. The signature covers the brief and the config as they were
// read; the engine compares them again at every claim.

const crypto = require('crypto');

const DEFAULTS = {
  version: 1,
  mode: 'auto',
  tracker: { kind: 'markdown', project: null, area: null },
  wiki: { kind: 'none', space: null },
  git: { base: 'main', integration: 'factory/{run}/integration', push: false, openFinalPr: false },
  parallel: 1,
  budget: { sessions: 120, hours: 8, spendUsd: null, storySessions: 12, storyMinutes: 60 },
  caps: { reviewRounds: 3, storyAttempts: 2, epicRounds: 3, sameError: 3 },
  models: { plan: 'default', build: 'default', review: 'default', evaluate: 'default' },
  setup: [],
  checks: 'detect',
  // Only for "kete-loom factory run": what its sessions may run and reach besides the project's own checks and setup.
  unattended: { allow: [], domains: [], sessionUsd: 5 },
  dependencies: { allowNew: true, licences: ['MIT', 'Apache-2.0', 'BSD-2-Clause', 'BSD-3-Clause', 'ISC'] },
};

const CHOICES = {
  version: [1],
  mode: ['guided', 'auto'],
  'tracker.kind': ['markdown', 'kete', 'jira', 'azure-boards'],
  'wiki.kind': ['none', 'confluence', 'azure-wiki'],
  parallel: [1, 2, 3],
};
const isText = (v) => typeof v === 'string' && v.length > 0;
const isTextList = (v) => Array.isArray(v) && v.length > 0 && v.every(isText);
// Commands run without a shell, so anything only a shell understands is a mistake.
const isCommands = (v) => Array.isArray(v) && v.every((c) => isText(c) && !/[|&;<>$`"'()]/.test(c));
// Keys whose default does not show every value they may hold.
const SPECIAL = {
  'git.integration': [(v) => isText(v) && v.includes('{run}') && v !== 'factory/{run}' && /^[\w{}-]+([./][\w{}-]+)*$/.test(v), 'a branch name containing {run}, and not factory/{run} itself (story branches live under it)'],
  'budget.spendUsd': [(v) => v === null || (Number.isFinite(v) && v > 0), 'null or a positive number'],
  'budget.hours': [(v) => Number.isFinite(v) && v > 0, 'a positive number'],
  setup: [isCommands, 'a list of commands without shell syntax'],
  checks: [(v) => v === 'detect' || (isCommands(v) && v.length > 0), '"detect" or a list of commands without shell syntax'],
  'unattended.allow': [isCommands, 'a list of commands without shell syntax'],
  'unattended.domains': [(v) => Array.isArray(v) && v.every((d) => isText(d) && /^(\*\.)?[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(d)), 'a list of host names'],
  'unattended.sessionUsd': [(v) => Number.isFinite(v) && v > 0, 'a positive number'],
  'dependencies.licences': [isTextList, 'a list of licence names'],
};

function merge(defaults, given, at) {
  const out = {};
  const fail = (key, want) => {
    throw new Error(`factory.json: ${key} must be ${want}`);
  };
  if (!given || typeof given !== 'object' || Array.isArray(given)) fail(at || 'the file', 'an object');
  for (const key of Object.keys(given)) if (!Object.hasOwn(defaults, key)) throw new Error(`factory.json: unknown key ${at ? `${at}.` : ''}${key}`);
  for (const [key, value] of Object.entries(defaults)) {
    const name = at ? `${at}.${key}` : key;
    const v = Object.hasOwn(given, key) ? given[key] : value;
    if (SPECIAL[name]) {
      if (!SPECIAL[name][0](v)) fail(name, SPECIAL[name][1]);
    } else if (CHOICES[name]) {
      if (!CHOICES[name].includes(v)) fail(name, `one of ${CHOICES[name].join(', ')}`);
    } else if (value === null) {
      if (v !== null && !isText(v)) fail(name, 'null or text');
    } else if (typeof value === 'object') {
      out[key] = merge(value, v, name);
      continue;
    } else if (typeof value === 'number') {
      if (!Number.isInteger(v) || v < 1) fail(name, 'a whole number above 0');
    } else if (typeof v !== typeof value || v === '') fail(name, `a ${typeof value}`);
    out[key] = v;
  }
  return out;
}

function loadConfig(text) {
  let given;
  try {
    given = JSON.parse(text);
  } catch (e) {
    throw new Error(`factory.json is not valid JSON: ${e.message}`);
  }
  return merge(DEFAULTS, given, '');
}

const sha = (data) => crypto.createHash('sha256').update(data).digest('hex');
// Git may change line endings on checkout; that is not a change of the brief.
const briefHash = (brief) => sha(String(brief).replace(/\r\n/g, '\n'));
const contractHash = (brief, config) => sha(JSON.stringify([briefHash(brief), config]));

const minutes = (n) => (n % 60 ? `${n} minutes` : `${n / 60} hour${n === 60 ? '' : 's'}`);

function render(state, brief) {
  const { config: c, contract } = state;
  // A draft shows the listed commands too; they are fixed when it is signed.
  const checks = state.checks.length || !Array.isArray(c.checks) ? state.checks : c.checks;
  const stories = Object.values(state.stories);
  const integration = c.git.integration.replace('{run}', state.run);
  const yes = (v) => (v ? 'yes' : 'no');
  const signed = !contract.signed ? 'NOT SIGNED' : `${contract.how === 'terminal' ? 'signed at a terminal' : 'approved in chat (an unattended run needs a signature at a terminal)'}, ${new Date(contract.at).toISOString()}`;
  return `# Run contract: ${state.run}

Status: ${signed}
Contract: ${contract.hash.slice(0, 12)}

- **Brief:** ${state.brief} @ ${briefHash(brief).slice(0, 12)}
- **Mode:** ${c.mode}
- **Tracker:** ${[c.tracker.kind, c.tracker.project, c.tracker.area].filter(Boolean).join(' / ')}. **Wiki:** ${[c.wiki.kind, c.wiki.space].filter(Boolean).join(' / ')}
- **May write:** items this run created or lists, \`kete:*\` labels, comments, branches under \`factory/${state.run}/\`
- **May add:** stories that repair what an epic or release check found, inside this scope
- **May install:** ${c.dependencies.allowNew ? `new packages under ${c.dependencies.licences.join(', ')}` : 'no new packages'}
- **Repository:** push: ${yes(c.git.push)}; open the final pull request: ${yes(c.git.openFinalPr)}; integrates on \`${integration}\`, from \`${c.git.base}\`
- **Budget:** ${c.budget.sessions} sessions, ${minutes(c.budget.hours * 60)}, ${c.budget.spendUsd ? `$${c.budget.spendUsd}` : 'no spend limit (sessions and time are the budget)'}; per story ${c.budget.storySessions} sessions, ${minutes(c.budget.storyMinutes)}
- **Stories at a time:** ${c.parallel}
- **Checks:** ${checks.length ? checks.map((x) => `\`${x}\``).join(', ') : 'none found yet; fixed when the first story sets them up'}
- **Code review:** once for each epic, when its stories are in
- **Security:** checked once, at the end, on everything the run built; a run that stops before that has not been checked
- **Setup:** ${c.setup.map((x) => `\`${x}\``).join(', ') || 'none'}
- **Unattended sessions** may also run: ${c.unattended.allow.map((x) => `\`${x}\``).join(', ') || 'nothing else'}; may reach: ${c.unattended.domains.join(', ') || 'no outside hosts'}; at most $${c.unattended.sessionUsd} each, where the host counts dollars
- **Stops when:** the release gate passes, the budget is spent, only parked work is left, or ${c.caps.sameError} stories in a row stop for the same reason
- **Never:** merge to \`${c.git.base}\`, deploy to production, set an item to Done, touch secrets, drop data

Changing the brief, the config or a must story voids this contract until a person signs again.

## Scope (${stories.length} stories)

${stories.map((s) => `- ${s.id} ${s.title} (${s.priority}, ${s.size}${s.dependsOn.length ? `, after ${s.dependsOn.join(', ')}` : ''})`).join('\n') || '- nothing imported yet'}
`;
}

module.exports = { DEFAULTS, loadConfig, contractHash, render };
