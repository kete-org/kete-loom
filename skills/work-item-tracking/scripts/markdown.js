'use strict';

// A tracker made of Markdown files: .planning/backlog/<epic>/<story>/story.md, with comments.md next to it and
// a generated BOARD.md. Works offline, and people can edit the files by hand.

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { STATUSES } = require('./work-item');

const COLUMNS = [['todo', 'To do'], ['in_progress', 'In progress'], ['in_review', 'In review'], ['done', 'Done'], ['cancelled', 'Cancelled']];
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40).replace(/-$/, '') || 'item';
const oneLine = (s) => String(s || '').replace(/\s*[\r\n]+\s*/g, ' ').trim();
const plain = /^[A-Za-z0-9][\w .,()/-]*$/;
const scalar = (s) => (s === '' || plain.test(s) ? s : JSON.stringify(s));
const list = (v) => `[${v.map((x) => (x.includes(',') ? JSON.stringify(oneLine(x)) : scalar(oneLine(x)))).join(', ')}]`;

function unquote(raw) {
  const v = raw.trim();
  if (/^".*"$/.test(v)) return JSON.parse(v);
  if (/^'.*'$/.test(v)) return v.slice(1, -1).replace(/''/g, "'");
  return v;
}
const parseList = (raw) => (raw.trim().replace(/^\[|\]$/g, '').match(/"(?:[^"\\]|\\.)*"|'(?:[^']|'')*'|[^,\s][^,]*/g) || []).map(unquote).filter(Boolean);

function writeAtomic(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, text);
  fs.renameSync(tmp, file);
}

function openMarkdown(root) {
  const base = path.join(root, '.planning', 'backlog');
  const url = (file) => path.relative(root, file).split(path.sep).join('/');
  const folders = (dir, prefix) =>
    fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory() && d.name.startsWith(prefix)).map((d) => path.join(dir, d.name)).sort() : [];

  function parse(file, type) {
    const text = fs.readFileSync(file, 'utf8');
    const m = /^---\n([\s\S]*?)\n---(?:\n([\s\S]*))?$/.exec(text.replace(/\r\n/g, '\n'));
    const bad = (why) => new Error(`${url(file)}: ${why}`);
    if (!m) throw bad('no frontmatter (--- ... ---) at the top');
    const data = {};
    for (const line of m[1].split('\n')) {
      if (!line.trim() || line.startsWith('#')) continue;
      const kv = /^([A-Za-z][\w-]*):(.*)$/.exec(line);
      if (!kv) throw bad(`cannot read "${line.trim()}"; write each field on one line, lists as [a, b]`);
      data[kv[1]] = kv[2].trim();
    }
    const read = (k, as) => {
      try {
        return as(data[k] || '');
      } catch {
        throw bad(`${k} has a broken quote`);
      }
    };
    const field = (k) => read(k, unquote);
    const many = (k) => {
      if (data[k] && !/^\[.*\]$/.test(data[k])) throw bad(`${k} must be a list, such as [a, b]`);
      return read(k, parseList);
    };
    if (!field('id')) throw bad('no id in the frontmatter');
    const status = field('status') || 'todo';
    if (!STATUSES.includes(status)) throw bad(`status "${status}" must be one of ${STATUSES.join(', ')}`);
    const [intro, ...sections] = (m[2] || '').split(/^## +/m);
    const section = (name) => {
      const hit = sections.find((s) => s.toLowerCase().startsWith(name));
      return hit ? hit.slice(hit.indexOf('\n') + 1).trim() : '';
    };
    return {
      key: field('id'), url: url(file), type, title: field('title'), description: intro.trim(),
      acceptanceCriteria: section('acceptance criteria').split(/^[-*] +/m).map((c) => oneLine(c).replace(/^AC\d+: */, '')).filter(Boolean),
      outOfScope: section('out of scope'), statusCategory: status, labels: many('labels'), parentKey: field('epic') || null,
      dependsOn: many('depends_on'), requirementIds: many('requirements'), priority: field('priority'), size: field('size'),
      externalKey: field('external_key'), rev: crypto.createHash('sha256').update(text).digest('hex').slice(0, 12), file,
    };
  }

  function items() {
    const out = [];
    for (const epic of folders(base, 'EPIC-')) {
      if (fs.existsSync(path.join(epic, 'epic.md'))) out.push(parse(path.join(epic, 'epic.md'), 'epic'));
      for (const story of folders(epic, 'ST-')) if (fs.existsSync(path.join(story, 'story.md'))) out.push(parse(path.join(story, 'story.md'), 'story'));
    }
    const seen = new Set();
    for (const i of out) {
      if (seen.has(i.key)) throw new Error(`${i.url}: the id ${i.key} is used twice`);
      seen.add(i.key);
    }
    return out;
  }

  const get = (key) => {
    const item = items().find((i) => i.key === key);
    if (!item) throw new Error(`no work item ${key} in ${url(base)}`);
    return item;
  };

  function refresh() {
    const all = items();
    if (!all.length) return;
    const stories = all.filter((i) => i.type === 'story');
    const row = (s) => {
      const about = [s.priority, s.size, ...s.labels].filter(Boolean).join(', ');
      return `- [${s.key} ${s.title.replace(/[[\]]/g, '\\$&')}](${path.relative(base, s.file).split(path.sep).join('/')})${about ? ` (${about})` : ''}`;
    };
    const columns = COLUMNS.map(([status, title]) => {
      const rows = stories.filter((s) => s.statusCategory === status).map(row);
      return `## ${title} (${rows.length})\n${rows.length ? `\n${rows.join('\n')}\n` : ''}`;
    });
    const text = `# Board\n\nGenerated from the story files; edit those instead.\n\n${columns.join('\n')}`;
    const file = path.join(base, 'BOARD.md');
    if (!fs.existsSync(file) || fs.readFileSync(file, 'utf8') !== text) writeAtomic(file, text);
  }

  function create(wanted) {
    const all = items();
    const keys = {};
    const byExternal = Object.fromEntries(all.filter((i) => i.externalKey).map((i) => [i.externalKey, i.key]));
    const next = { epic: 0, story: 0 };
    for (const i of all) next[i.type] = Math.max(next[i.type], Number(/(\d+)$/.exec(i.key)?.[1] || 0));
    // Keys first, so items can point at others later in the list.
    for (const w of wanted) {
      if (!['epic', 'story'].includes(w.type)) throw new Error(`"${w.title}": type must be epic or story`);
      if (!w.externalKey) throw new Error(`"${w.title}": externalKey is needed, so running this again creates nothing twice`);
      keys[w.externalKey] = byExternal[w.externalKey] || (w.type === 'epic' ? `EPIC-${String(++next.epic).padStart(2, '0')}` : `ST-${String(++next.story).padStart(3, '0')}`);
    }
    const known = new Set([...all.map((i) => i.key), ...Object.values(keys)]);
    const resolve = (ref, from) => {
      const key = keys[ref] || byExternal[ref] || ref;
      if (!known.has(key)) throw new Error(`"${from}" points at ${ref}, which does not exist`);
      return key;
    };
    const files = [];
    const epicDirs = Object.fromEntries(all.filter((i) => i.type === 'epic').map((i) => [i.key, path.dirname(i.file)]));
    for (const w of wanted) if (w.type === 'epic' && !epicDirs[keys[w.externalKey]]) epicDirs[keys[w.externalKey]] = path.join(base, `${keys[w.externalKey]}-${slug(w.title)}`);
    for (const w of wanted) {
      if (byExternal[w.externalKey]) continue;
      const id = keys[w.externalKey];
      const title = oneLine(w.title);
      if (!title) throw new Error(`${w.externalKey} has no title`);
      const epic = w.type === 'story' ? resolve(w.parentKey, title) : null;
      if (epic && !epicDirs[epic]) throw new Error(`"${title}": ${epic} is not an epic`);
      const head = [
        `id: ${id}`, epic && `epic: ${epic}`, `title: ${scalar(title)}`, 'status: todo', 'labels: []', `priority: ${scalar(oneLine(w.priority))}`, w.type === 'story' && `size: ${scalar(oneLine(w.size))}`,
        `requirements: ${list(w.requirementIds || [])}`, `depends_on: ${list((w.dependsOn || []).map((d) => resolve(d, title)))}`, `external_key: ${JSON.stringify(oneLine(w.externalKey))}`,
      ].filter(Boolean);
      const body = [(w.description || '').trim()];
      if (w.type === 'story') body.push(`## Acceptance criteria\n\n${(w.acceptanceCriteria || []).map((c, i) => `- AC${i + 1}: ${oneLine(c)}`).join('\n')}`);
      if (w.outOfScope) body.push(`## Out of scope\n\n${w.outOfScope.trim()}`);
      files.push([w.type === 'epic' ? path.join(epicDirs[id], 'epic.md') : path.join(epicDirs[epic], `${id}-${slug(title)}`, 'story.md'), `---\n${head.join('\n')}\n---\n\n${body.join('\n\n').trim()}\n`]);
    }
    for (const [file, text] of files) writeAtomic(file, text);
    refresh();
    return keys;
  }

  // Changes status and labels only, line by line, so whatever a person added stays.
  function update(key, { statusCategory, labels }, rev) {
    const item = get(key);
    if (item.rev !== rev) throw Object.assign(new Error(`${key} changed since it was read`), { code: 'CONFLICT' });
    let text = fs.readFileSync(item.file, 'utf8');
    const set = (name, value) => {
      const [head] = /^---\r?\n[\s\S]*?\r?\n---/.exec(text);
      const line = new RegExp(`^${name}:[^\\r\\n]*`, 'm');
      const changed = line.test(head) ? head.replace(line, () => `${name}: ${value}`) : head.replace(/(\r?\n)---$/, (_, eol) => `${eol}${name}: ${value}${eol}---`);
      text = changed + text.slice(head.length);
    };
    if (statusCategory) {
      if (!STATUSES.includes(statusCategory)) throw new Error(`unknown status "${statusCategory}"`);
      set('status', statusCategory);
    }
    if (labels) set('labels', list(labels));
    writeAtomic(item.file, text);
    refresh();
  }

  const commentsFile = (key) => path.join(path.dirname(get(key).file), 'comments.md');
  const MARK = /^<!-- kete:(\S+) -->$/m;

  function comments(key) {
    const file = commentsFile(key);
    return fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split(new RegExp(MARK.source, 'm')).slice(1).filter((_, i) => i % 2).map((t) => t.trim()) : [];
  }

  // The id makes a repeated comment harmless, for example after a kill.
  function comment(key, text, id) {
    const file = commentsFile(key);
    const old = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '# Comments\n';
    const mark = `<!-- kete:${id} -->`;
    if (!old.includes(mark)) writeAtomic(file, `${old}\n${mark}\n${text.replace(/<!--/g, '&lt;!--').trim()}\n`);
  }

  return { name: 'markdown', list: () => items().map(({ file, ...i }) => i), create, update, comment, comments, refresh };
}

module.exports = { openMarkdown };
