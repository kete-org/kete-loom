#!/usr/bin/env node
'use strict';

// The backlog from the command line: the Markdown files, or with --kind the tracker in the cloud.
// Usage: tracker.js [--kind jira|azure-boards --project <name> [--area <name>]] create <items.json> | list | check | coverage [requirements.md] | board
// Exit codes: 0 done, 1 check or coverage found problems, 2 wrong usage or an unreadable backlog.

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { openTracker } = require('./open');
const { problems } = require('./work-item');
const { coverage, cycles } = require('./coverage');

async function main(argv) {
  const opts = {};
  while (/^--(?:kind|project|area)$/.test(argv[0] || '')) opts[argv.shift().slice(2)] = argv.shift();
  const [command, file] = argv;
  // The backlog lives in the main checkout, also when this runs in a worktree.
  const main = /^worktree (.*)$/m.exec(execFileSync('git', ['worktree', 'list', '--porcelain'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }))[1];
  const tracker = openTracker(opts, path.resolve(main));
  if (command === 'create' && file) return console.log(JSON.stringify(await tracker.create(JSON.parse(fs.readFileSync(file, 'utf8'))), null, 2));
  if (command === 'list') return console.log(JSON.stringify(await tracker.list(), null, 2));
  if (command === 'board') return tracker.refresh();
  if (command === 'check') {
    const items = await tracker.list();
    const known = new Set(items.map((i) => i.key));
    let bad = 0;
    for (const i of items.filter((x) => x.type === 'story' && x.statusCategory !== 'cancelled')) {
      const found = [...problems(i), ...i.dependsOn.filter((d) => !known.has(d)).map((d) => `depends on ${d}, which does not exist`)];
      bad += found.length;
      for (const p of found) console.log(`${i.key} ${i.title}: ${p}`);
    }
    for (const c of cycles(items)) {
      bad += 1;
      console.log(`stories depend on each other in a circle: ${c}`);
    }
    console.log(`${items.filter((i) => i.type === 'story').length} stories, ${bad} problem(s)`);
    process.exitCode = bad ? 1 : 0;
    return undefined;
  }
  if (command === 'coverage') {
    const found = coverage(fs.readFileSync(file || path.join(path.resolve(main), '.planning', 'REQUIREMENTS.md'), 'utf8'), await tracker.list());
    for (const p of found.problems) console.log(p);
    console.log(`${found.covered} of ${found.needed} must and should requirements have a story${found.assumed.length ? `; assumed, for a person to approve: ${found.assumed.join(', ')}` : ''}`);
    process.exitCode = found.problems.length ? 1 : 0;
    return undefined;
  }
  throw new Error('usage: tracker.js [--kind jira|azure-boards --project <name> [--area <name>]] create <items.json> | list | check | coverage [requirements.md] | board');
}

main(process.argv.slice(2)).catch((e) => {
  console.error(`tracker: ${e.message}`);
  process.exitCode = 2;
});
