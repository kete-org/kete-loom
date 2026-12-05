'use strict';

// Blocks shell commands that destroy data or systems before they run.
// check({ command, cwd }) -> { block: true, reason } | { block: false }
// Pure and dependency-free: the kete-loom hook runner calls it for every host.

// shortcut: regex over shell segments, not a shell parser; quoting tricks can evade it. It is a
// seatbelt against agent mistakes, not a security boundary.
// A lone `&` between spaces also starts a new command (`true & rm -rf ~`); one inside a word is
// part of it (`https://x/i?a=1&b=2`), and `>&` and `&>` are redirections.
const SEGMENT_SPLIT = /\s*(?:&&|\|\||;|\n|(?<=\s)&(?=\s|$))\s*/;

// sudo and doas options that take a value (`sudo -u root rm ...`).
const SUDO_VALUE = new Set(['-u', '-g', '-C', '-D', '-h', '-p', '-r', '-t', '-U']);
const WRAPPERS = new Set(['command', 'builtin', 'exec', 'nohup', 'time', 'env']);
// Wrapper options that take a value (`env -u NAME rm ...`, `time -o file rm ...`).
const WRAPPER_VALUE = new Set(['-u', '-C', '-o', '-f']);
// git global options that take a value in the next word (`git --git-dir .git push`).
const GIT_VALUE = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--super-prefix']);

// The command a segment really runs: sudo/doas, wrappers like `command` and `env`, and VAR=value
// prefixes dropped, and `/bin/rm` reduced to `rm`. A token walk, so it can't backtrack.
function program(segment) {
  const w = segment.split(/\s+/);
  let i = 0;
  while (i < w.length) {
    if (w[i] === 'sudo' || w[i] === 'doas') {
      i++;
      while (i < w.length && w[i].startsWith('-')) i += SUDO_VALUE.has(w[i]) ? 2 : 1;
    } else if (WRAPPERS.has(w[i])) {
      i++;
      while (i < w.length && w[i].startsWith('-')) i += WRAPPER_VALUE.has(w[i]) ? 2 : 1;
    } else if (/^[A-Za-z_]\w*=/.test(w[i])) i++;
    else break;
  }
  const rest = w.slice(i);
  if (rest.length) rest[0] = rest[0].replace(/^.*\//, '');
  return rest.join(' ');
}

// What follows git's global options (`git -C dir push` -> `push`), or null when it isn't git.
function gitArgs(s) {
  const w = s.split(/\s+/);
  if (w[0] !== 'git') return null;
  let i = 1;
  while (i < w.length && w[i].startsWith('-')) i += GIT_VALUE.has(w[i]) ? 2 : 1;
  return w.slice(i).join(' ');
}

// The command handed to `sh -c '...'`, `bash -lc "..."` or `eval "..."`, so it gets checked too.
function nested(s) {
  const m = /^(?:(?:ba|z|da|k)?sh\s+-[a-zA-Z]*c[a-zA-Z]*|eval)\s+(['"])(.*)\1\s*$/.exec(s);
  return m ? m[2] : null;
}

const ROOTISH = String.raw`(?:/|/\*|~|~/|~/\*|\$HOME|\$\{HOME\}|\$HOME/|\$\{HOME\}/|\$HOME/\*|\.\.?/?|\*)`;
const PROTECTED = new Set(['main', 'master', 'trunk', 'production', 'prod', 'release']);

// `git push -f origin feature/main-fix` is fine; `git push -f origin main` or `+main` or `HEAD:main` is not.
function forcePushesProtected(s) {
  const args = s.split(/\s+/).slice(2);
  const force = args.some((a) => a === '-f' || a === '--force' || /^-[a-zA-Z]*f[a-zA-Z]*$/.test(a)) && !args.some((a) => a.startsWith('--force-with-lease'));
  const refs = args.filter((a) => !a.startsWith('-')).slice(1); // first non-flag is the remote
  return refs.some((r) => {
    const dst = r.replace(/^\+/, '').split(':').pop().replace(/^refs\/heads\//, '');
    return PROTECTED.has(dst) && (force || r.startsWith('+'));
  });
}

const RULES = [
  {
    // rm with both recursive and force flags, aimed at /, ~, $HOME, . or ..
    // Case-insensitive: `rm -Rf` is the same command.
    test: (s) => /^rm\s/.test(s) && /\s-(?:[a-zA-Z]*r[a-zA-Z]*f|[a-zA-Z]*f[a-zA-Z]*r)\b|\s--recursive\b.*\s--force\b|\s--force\b.*\s--recursive\b|\s-r\b.*\s-f\b|\s-f\b.*\s-r\b/i.test(s)
      && new RegExp(String.raw`\s["']?${ROOTISH}["']?(?:/\*?)?(?:\s|$)`).test(s) || /^rm\s.*--no-preserve-root/.test(s),
    reason: 'deletes everything under /, your home folder or the whole working tree. Delete the specific paths you mean instead.',
  },
  {
    test: (s) => {
      const args = gitArgs(s);
      return args !== null && /^push\b/.test(args) && forcePushesProtected(`git ${args}`);
    },
    reason: 'force-pushes a protected branch (main, master, release...). Push a new branch, or use --force-with-lease on your own branch.',
  },
  {
    test: (s) => /^(?:mkfs(?:\.\w+)?|wipefs|fdisk|sfdisk|parted)\b/.test(s) || /^dd\b.*\bof=\/dev\/(?!null\b|zero\b|stdout\b|stderr\b)/.test(s) || /(?:^|\s)>\s*\/dev\/(?:sd|nvme|disk|hd|vd)\w*/.test(s),
    reason: 'writes directly to a disk device, which destroys its data.',
  },
  {
    test: (s) => /^(?:chmod|chown|chgrp)\s+(?:-\S*R\S*|--recursive)\b/.test(s) && new RegExp(String.raw`\s["']?(?:/|~|\$HOME|\$\{HOME\})["']?(?:\s|$)`).test(s),
    reason: 'recursively changes permissions or ownership of / or your home folder.',
  },
  {
    test: (s) => /^(?:curl|wget)\b/.test(s) && /\|\s*(?:sudo\s+)?(?:ba|z|da|k)?sh\b/.test(s),
    reason: 'pipes a script from the internet straight into a shell. Download it, read it, then run it.',
  },
  {
    test: (s) => /\bdrop\s+(?:database|schema)\b/i.test(s) && /^(?:psql|mysql|mariadb|sqlite3|sqlcmd|mongosh|clickhouse(?:-client)?|cockroach)\b/.test(s),
    reason: 'drops a whole database or schema.',
  },
  {
    test: (s) => /^(?:terraform|tofu)\s+(?:destroy\b|apply\b.*\s-destroy\b)/.test(s) && /\s-auto-approve\b/.test(s),
    reason: 'destroys infrastructure without a review step. Run the plan and let a person approve it.',
  },
];

function check(event) {
  const command = typeof event.command === 'string' ? event.command : '';
  // Checked on the whole command: a fork bomb contains `;`, which the segment split would cut.
  if (/:\s*\(\s*\)\s*\{\s*:\s*\|\s*:\s*&\s*\}\s*;?\s*:/.test(command)) {
    return { block: true, reason: 'Blocked by kete-loom (block-dangerous-commands): this command is a fork bomb.' };
  }
  // Pipes stay inside a segment so `curl ... | sh` is seen whole.
  for (const raw of command.split(SEGMENT_SPLIT)) {
    const segment = program(raw.trim());
    if (!segment) continue;
    const inner = nested(segment);
    if (inner !== null) {
      const r = check({ ...event, command: inner });
      if (r.block) return r;
      continue;
    }
    const rule = RULES.find((r) => r.test(segment));
    if (rule) return { block: true, reason: `Blocked by kete-loom (block-dangerous-commands): \`${raw.trim().slice(0, 120)}\` ${rule.reason}` };
  }
  return { block: false };
}

module.exports = { check };
