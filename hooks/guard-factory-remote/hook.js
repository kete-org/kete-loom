'use strict';

// During a software-factory run, blocks what the contract leaves to a person: pushing to the default branch,
// merging into it, and deploying or publishing. Also every push when the contract says "push: no".
// shortcut: reads the command text, so odd quoting, a script or an npm alias gets past it. Protect the branch on
// the server for real enforcement. check({ command, cwd }) -> verdict. Runs nothing.

const fs = require('fs');
const path = require('path');

const SEGMENT_SPLIT = /\s*(?:&&|\|\|?|;|\n|(?<=\s)&(?=\s|$))\s*/;
const SKIP = new Set(['sudo', 'doas', 'command', 'builtin', 'exec', 'nohup', 'time', 'env', 'npx', 'bunx', '-y', '--yes']);
const GIT_VALUE = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace']);

const read = (file) => {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return null;
  }
};

// The branch of the checkout a folder is in, and the runs its repository has going.
function repo(at) {
  for (let dir = path.resolve(at); ; dir = path.dirname(dir)) {
    const dot = path.join(dir, '.git');
    const stat = fs.statSync(dot, { throwIfNoEntry: false });
    if (stat) {
      const link = stat.isDirectory() ? null : /^gitdir:\s*(.+)$/m.exec(read(dot) || '');
      const own = link ? path.resolve(dir, link[1].trim()) : dot;
      const runs = path.join(path.resolve(own, (read(path.join(own, 'commondir')) || '.').trim()), 'kete-loom', 'factory');
      const branch = /^ref: refs\/heads\/(.+)$/m.exec(read(path.join(own, 'HEAD')) || '');
      const active = (fs.existsSync(runs) ? fs.readdirSync(runs) : [])
        .map((n) => read(path.join(runs, n, 'state.json')))
        .filter(Boolean)
        .map((text) => JSON.parse(text))
        .filter((s) => ['running', 'paused'].includes(s.status));
      return { branch: branch && branch[1].trim(), runs: active };
    }
    if (dir === path.dirname(dir)) return { branch: null, runs: [] };
  }
}

const bare = (ref) => ref.replace(/^\+/, '').split(':').pop().replace(/^refs\/heads\//, '');

function gitProblem(words, cwd) {
  let i = 1;
  let dir = cwd;
  while (i < words.length && words[i].startsWith('-')) {
    if (words[i] === '-C' && words[i + 1]) dir = path.resolve(dir, words[i + 1]);
    i += GIT_VALUE.has(words[i]) ? 2 : 1;
  }
  const [verb, ...args] = words.slice(i);
  if (!['push', 'merge'].includes(verb)) return null;
  const { branch, runs } = repo(dir);
  const plain = args.filter((a) => !a.startsWith('-'));
  for (const s of runs) {
    if (verb === 'merge') {
      if (branch === s.base && plain.some((a) => a.startsWith(`factory/${s.run}/`))) return [s, `merges the run into ${s.base}`];
      continue;
    }
    if (args.includes('--dry-run') || args.includes('-n')) continue;
    const refs = plain.slice(1).map((r) => (r === 'HEAD' ? branch : bare(r)));
    if (args.some((a) => ['--all', '--mirror', '--branches'].includes(a)) || refs.includes(s.base) || (!refs.length && branch === s.base)) return [s, `pushes to ${s.base}`];
    if (!s.config.git.push) return [s, 'pushes, and the signed contract says "push: no"'];
  }
  return null;
}

const REMOTE = [
  [/^gh pr merge\b|^glab mr (?:merge|accept)\b|^az repos pr update\b.*(?:--status[ =]completed|--auto-complete[ =]true)|^gh api\b.*\/merges?\b/, 'merges a pull request'],
  [/^(?:npm|pnpm|yarn|bun|cargo|poetry|uv) publish\b|^twine upload\b|^gem push\b|^docker (?:image )?push\b|^gh release create\b|^eas submit\b/, 'publishes a release'],
  [/^(?:vercel|now)\b.*\s--prod\b|^netlify deploy\b.*\s(?:--prod|-p)\b|^(?:firebase|fly|flyctl|sam|cdk|serverless|sls|railway up|wrangler|wrangler pages|gcloud app|gcloud run|eas) ?(?:deploy|publish|up|update)\b|^(?:terraform|tofu|pulumi) (?:apply|destroy|up)\b|^kubectl (?:apply|create|delete|replace|patch|scale|rollout|set)\b|^helm (?:install|upgrade|uninstall|rollback)\b|^gh workflow run\b|^aws (?:cloudformation deploy|ecs update-service|lambda update-function-code|s3 sync)\b|^az webapp (?:deploy|up)\b|^git push (?:heroku|dokku)\b/, 'deploys'],
  [/^(?:npm|pnpm|yarn|bun)(?: run)? (?:deploy|release)\b/, 'deploys'],
];

function check(event) {
  const command = typeof event.command === 'string' ? event.command : '';
  let cwd = path.resolve(event.cwd || process.cwd());
  // `sh -c "..."` as a whole, before the split below cuts it.
  const inner = /^(?:(?:ba|z|da|k)?sh\s+-[a-zA-Z]*c[a-zA-Z]*|eval)\s+(['"])([\s\S]*)\1\s*$/.exec(command.trim());
  if (inner) return check({ ...event, command: inner[2] });
  for (const raw of command.split(SEGMENT_SPLIT)) {
    const words = raw.trim().split(/\s+/).map((w) => w.replace(/^["']|["']$/g, ''));
    while (words.length && (SKIP.has(words[0]) || /^[A-Za-z_]\w*=/.test(words[0]))) words.shift();
    if (!words.length) continue;
    words[0] = words[0].replace(/^.*\//, '');
    if (words[0] === 'cd' && words[1]) {
      cwd = path.resolve(cwd, words[1]);
      continue;
    }
    const line = words.join(' ');
    const rule = REMOTE.find(([re]) => re.test(line));
    const [run] = rule ? repo(cwd).runs : [];
    const found = run ? [run, rule[1]] : words[0] === 'git' ? gitProblem(words, cwd) : null;
    if (found) return { block: true, reason: `Blocked by kete-loom (guard-factory-remote): \`${raw.trim().slice(0, 120)}\` ${found[1]}. During factory run ${found[0].run} a person does that. If the user has decided to do it now, end the run first with "factory.js stop --run ${found[0].run}".` };
  }
  return { block: false };
}

module.exports = { check };
