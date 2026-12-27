'use strict';

// What the engine needs from git: where the run lives and what the main checkout holds.

const { execFileSync, spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

// Nothing of the project has business in the tracker: not its commands, and not what git may start.
const withoutTracker = (env) => Object.fromEntries(Object.entries(env).filter(([k]) => !/^(?:JIRA_API_TOKEN|AZURE_DEVOPS_TOKEN|AZURE_DEVOPS_EXT_PAT)$/i.test(k)));

// Without the repository's git hooks: a story can change those, and they would run here with the user's rights. The
// engine runs the project's checks itself.
function git(args, cwd, env) {
  try {
    return execFileSync('git', ['-c', 'core.hooksPath=/dev/null', ...args], { cwd, encoding: 'utf8', env: { ...withoutTracker(process.env), ...env }, stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 28 }).trim();
  } catch (e) {
    throw new Error(`git ${args[0]} failed: ${String(e.stderr || e.message).trim()}`);
  }
}

// Every worktree of a repository shares one git folder, so every session finds the same run there.
function locate(cwd) {
  const common = git(['rev-parse', '--path-format=absolute', '--git-common-dir'], cwd);
  const main = fs.realpathSync.native(/^worktree (.*)$/m.exec(git(['worktree', 'list', '--porcelain'], cwd))[1]);
  return { main, runs: path.join(common, 'kete-loom', 'factory') };
}

const hasRef = (ref, cwd) => {
  try {
    git(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], cwd);
    return true;
  } catch {
    return false;
  }
};

// The project's own check commands, from the verification-loop skill installed next to this one.
function detectChecks(dir) {
  const script = path.join(__dirname, '..', '..', 'verification-loop', 'scripts', 'detect-checks.js');
  if (!fs.existsSync(script)) throw new Error('"checks": "detect" needs the verification-loop skill (npx @ketecode/loom install --skill verification-loop), or list the commands in factory.json');
  const r = spawnSync(process.execPath, [script, dir], { encoding: 'utf8' });
  if (r.status !== 0 && r.status !== 3) throw new Error(`could not detect the project's checks: ${r.stderr.trim()}`); // 3: there are none
  return JSON.parse(r.stdout).checks.map((c) => c.command);
}

module.exports = { withoutTracker, git, locate, hasRef, detectChecks };
