#!/usr/bin/env node
'use strict';

// The Markdown backlog from the command line.
// Usage: tracker.js create <items.json> | list | check | coverage [requirements.md] | board
// Exit codes: 0 done, 1 check or coverage found problems, 2 wrong usage or an unreadable backlog.

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { openMarkdown } = require('./markdown');
const { problems } = require('./work-item');
const { coverage, cycles } = require('./coverage');

function main([command, file]) {
  // The backlog lives in the main checkout, also when this runs in a worktree.
  const main = /^worktree (.*)$/m.exec(execFileSync('git', ['worktree', 'list', '--porcelain'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }))[1];
  const tracker = openMarkdown(path.resolve(main));
  if (command === 'create' && file) return console.log(JSON.stringify(tracker.create(JSON.parse(fs.readFileSync(file, 'utf8'))), null, 2));
  if (command === 'list') return console.log(JSON.stringify(tracker.list(), null, 2));
  if (command === 'board') return tracker.refresh();
  if (command === 'check') {
    const items = tracker.list();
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
    const found = coverage(fs.readFileSync(file || path.join(path.resolve(main), '.planning', 'REQUIREMENTS.md'), 'utf8'), tracker.list());
    for (const p of found.problems) console.log(p);
    console.log(`${found.covered} of ${found.needed} must and should requirements have a story${found.assumed.length ? `; assumed, for a person to approve: ${found.assumed.join(', ')}` : ''}`);
    process.exitCode = found.problems.length ? 1 : 0;
    return undefined;
  }
  throw new Error('usage: tracker.js create <items.json> | list | check | coverage [requirements.md] | board');
}

try {
  main(process.argv.slice(2));
} catch (e) {
  console.error(`tracker: ${e.message}`);
  process.exitCode = 2;
}
