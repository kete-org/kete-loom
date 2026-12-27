'use strict';

// A headless agent that follows a script instead of a model: it builds stories that each add one module, asks about
// the vague one and never gets the hard one right. `overrides[name]` replaces its answer for one kind of session.
// Run as a program (node fake-host.js <repo> <kill after n integrations>) it is the driver's child for kill tests.

const fs = require('fs');
const path = require('path');

const json = (o) => `Done.\n\n\`\`\`json\n${JSON.stringify(o)}\n\`\`\``;

function fakeHost({ overrides = {}, usd = 0.1 } = {}) {
  const calls = [];
  const put = (cwd, file, text) => {
    fs.mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true });
    fs.writeFileSync(path.join(cwd, file), text);
  };
  const ACTS = {
    plan({ cwd, story, prompt }) {
      if (/Vague/.test(prompt)) return json({ status: 'needs_person', question: '1. Which report? I suggest the monthly one.' });
      put(cwd, `.planning/evidence/${story}/plan.md`, `SECRET-PLAN for ${story}\n`);
      return json({ status: 'ok', files: [`src/${story}.js`, `test/${story}.js`] });
    },
    'plan-check': () => json({ result: 'pass', findings: 'every criterion has a task' }),
    tests({ cwd, story }) {
      put(cwd, `test/${story}.js`, `require('assert').strictEqual(require('../src/${story}'), 1);\n`);
      return json({ status: 'ok', files: [`test/${story}.js`], command: `node test/${story}.js`, holdouts: [{ title: 'twice', steps: 'do it twice', expect: 'the same' }] });
    },
    build({ cwd, story, prompt }) {
      put(cwd, `src/${story}.js`, `module.exports = ${/Hard/.test(prompt) ? 2 : 1};\n`);
      return json({ status: 'ok' });
    },
    integrate: () => json({ status: 'ok' }),
    review: () => json(Object.fromEntries(['spec', 'quality', 'security'].map((k) => [k, { result: 'pass', findings: 'read src and test' }]))),
    evaluate: ({ prompt }) => `Commit: ${/clean checkout of commit (\w+)/.exec(prompt)[1]}\n\n${[...prompt.matchAll(/^- (ST-\d+) (AC\d+):/gm)].map((m) => `| ${m[1]} ${m[2]} | PASS | ran it -> 1 |`).join('\n')}\n${[...prompt.matchAll(/^Holdout scenarios of (ST-\d+):/gm)].map((m) => `| ${m[1]} H1 | PASS | held |`).join('\n')}`,
    security: () => json({ result: 'pass', findings: 'read the whole change' }),
    docs: () => json({ result: 'pass', findings: 'read README' }),
    fix: () => json({ status: 'ok', stories: [{ epic: 'EPIC-01', title: 'Repair the sum', description: 'It is wrong.', acceptanceCriteria: ['Given 1, when I add, then I see 1.'], size: 'S' }] }),
  };
  return {
    name: 'fake', countsUsd: true, ownEnv: /^FAKE_/, projectConfig: ['.claude/settings.json'], calls, check: () => '1.0',
    async run(o) {
      calls.push(o);
      const act = overrides[o.name] || ACTS[o.name];
      const out = await act({ ...o, nth: calls.filter((c) => c.name === o.name && c.story === o.story).length, usual: ACTS[o.name] });
      return { ok: true, usd, error: null, limited: false, denied: [], ...(typeof out === 'string' ? { text: out } : { text: '', ...out }) };
    },
  };
}

module.exports = { fakeHost, json };

if (require.main === module) {
  const { run } = require('../../scripts/lib/factory-run');
  const [cwd, killAfter] = process.argv.slice(2);
  let done = 0;
  const host = fakeHost();
  // Dies like a power cut, in the middle of the run.
  const log = (l) => {
    console.log(l);
    if (/ integrated$/.test(l) && ++done === Number(killAfter)) process.kill(process.pid, 'SIGKILL');
  };
  run({ cwd, host, log, scanner: () => ({ text: 'nothing found', missing: [] }) }).then((code) => (process.exitCode = code));
}
