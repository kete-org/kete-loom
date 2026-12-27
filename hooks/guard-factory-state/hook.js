'use strict';

// During a software-factory run, blocks edits by hand to the run's record, the signed contract and locked tests.
// The engine is the only writer of the first, a person of the second, the tests' author of the third.
// Reads a few files, runs nothing. check({ files: [{ path }], cwd }) -> verdict.

const fs = require('fs');
const path = require('path');

const read = (file) => {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return null;
  }
};

// The checkout a path is in and the git folder all its worktrees share, or null outside git.
function checkout(at) {
  for (let dir = at; ; dir = path.dirname(dir)) {
    const dot = path.join(dir, '.git');
    const stat = fs.statSync(dot, { throwIfNoEntry: false });
    if (stat && stat.isDirectory()) return { root: dir, common: dot, main: true };
    const link = stat && /^gitdir:\s*(.+)$/m.exec(read(dot) || '');
    if (link) {
      const own = path.resolve(dir, link[1].trim());
      return { root: dir, common: path.resolve(own, (read(path.join(own, 'commondir')) || '.').trim()), main: false };
    }
    if (dir === path.dirname(dir)) return null;
  }
}

function activeRuns(common) {
  const dir = path.join(common, 'kete-loom', 'factory');
  const names = fs.existsSync(dir) ? fs.readdirSync(dir) : [];
  return names
    .map((n) => read(path.join(dir, n, 'state.json')))
    .filter(Boolean)
    .map((text) => JSON.parse(text))
    .filter((s) => s.status !== 'stopped');
}

const BUILT = ['tests_locked', 'building', 'verifying', 'reviewing'];

function problem(file) {
  if (/(?:^|\/)kete-loom\/factory\/[^/]+\/(?:events\.jsonl|state\.json|lock)$/.test(file.split(path.sep).join('/'))) return 'is the record of a factory run. Only the engine writes it, and a changed line stops the run. Use the factory.js commands.';
  const at = checkout(path.dirname(file));
  if (!at) return null;
  const rel = path.relative(at.root, file).split(path.sep).join('/');
  for (const s of activeRuns(at.common)) {
    if (new RegExp(`^\\.planning/factory/${s.run}/(?:contract\\.md|state\\.json|events\\.jsonl)$`).test(rel)) return `is written by the factory engine for run ${s.run}. Change the brief or the settings with the user, who then signs again.`;
    if (at.main && s.status === 'running' && s.contract.signed && [s.brief, '.planning/factory.json'].includes(rel)) return `is part of the contract the user signed for run ${s.run}. Ask them. If they want the change, run "factory.js pause" first; they sign again afterwards.`;
    const story = Object.values(s.stories).find((x) => [x.id, `${x.id}-a${x.attempt}`].includes(path.basename(at.root)));
    if (!story || !BUILT.includes(story.state) || !story.locks || story.locks.open) continue;
    const owner = [story, ...Object.values(s.stories).filter((x) => ['integrated', 'released'].includes(x.state))].find((x) => x.locks && Object.hasOwn(x.locks.files, rel));
    if (owner) return `is a locked acceptance test of ${owner.id}. Fix the code instead. If the test contradicts the story, its author corrects it after "factory.js unlock-tests ${story.id} --reason <why>".`;
  }
  return null;
}

function check(event) {
  const cwd = path.resolve(event.cwd || process.cwd());
  for (const f of event.files || []) {
    if (!f || typeof f.path !== 'string') continue;
    const why = problem(path.resolve(cwd, f.path));
    if (why) return { block: true, reason: `Blocked by kete-loom (guard-factory-state): \`${f.path}\` ${why}` };
  }
  return { block: false };
}

module.exports = { check };
