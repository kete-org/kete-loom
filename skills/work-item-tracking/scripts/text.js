'use strict';

// Plain Markdown to and from what the cloud trackers store: headings, lists, tables, code, bold and links. Anything
// else a person used there comes back as its text.

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const FENCE = /^```/;
const BULLET = /^\s*(?:[-*]|\d+[.)]) +/;
const HEADING = /^(#{1,6}) +(.*)$/;

// Markdown as a list of blocks: { heading, text }, { items }, { rows }, { code } or { text }.
function blocks(text) {
  const out = [];
  let last = null;
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const h = HEADING.exec(line);
    if (FENCE.test(line)) {
      const end = lines.findIndex((l, n) => n > i && FENCE.test(l));
      const stop = end < 0 ? lines.length : end;
      out.push({ code: lines.slice(i + 1, stop).join('\n') });
      i = stop;
      last = null;
    } else if (!line.trim()) last = null;
    else if (h) {
      out.push({ heading: h[1].length, text: h[2] });
      last = null;
    } else if (/^\|.*\|\s*$/.test(line)) {
      const cells = line.trim().slice(1, -1).split(/(?<!\\)\|/).map((c) => c.trim());
      if (last && last.rows) {
        if (!cells.every((c) => /^:?-+:?$/.test(c))) last.rows.push(cells);
      } else out.push((last = { rows: [cells] }));
    } else if (BULLET.test(line)) {
      if (!last || !last.items) out.push((last = { items: [], ordered: /^\s*\d/.test(line) }));
      last.items.push(line.replace(BULLET, ''));
    } else if (last && last.items) last.items[last.items.length - 1] += ` ${line.trim()}`;
    else if (last && last.text !== undefined) last.text += `\n${line}`;
    else out.push((last = { text: line }));
  }
  return out;
}

const inline = (s) =>
  esc(s).split(/(`[^`]+`)/).map((part) => (/^`.+`$/.test(part) ? `<code>${part.slice(1, -1)}</code>` : part
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2">$1</a>'))).join('').replace(/\n/g, '<br />');
const toHtml = (text) => blocks(text).map((b) => {
  if (b.heading) return `<h${b.heading}>${inline(b.text)}</h${b.heading}>`;
  if (b.items) return `<${b.ordered ? 'ol' : 'ul'}>${b.items.map((i) => `<li>${inline(i)}</li>`).join('')}</${b.ordered ? 'ol' : 'ul'}>`;
  if (b.rows) return `<table><tbody>${b.rows.map((r, n) => `<tr>${r.map((c) => (n ? `<td>${inline(c)}</td>` : `<th>${inline(c)}</th>`)).join('')}</tr>`).join('')}</tbody></table>`;
  if (b.code !== undefined) return `<pre>${esc(b.code)}</pre>`;
  return `<p>${inline(b.text)}</p>`;
}).join('');

const ENTITY = { lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', amp: '&' };
const tidy = (s) => s.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
const fromHtml = (html) => tidy(String(html || '')
  .replace(/<!--[\s\S]*?-->/g, '')
  .replace(/\r?\n/g, ' ')
  .replace(/<h[1-6][^>]*>/gi, '\n\n## ')
  .replace(/<li[^>]*>\s*(?:<(?:p|div)[^>]*>)?/gi, '\n- ')
  .replace(/<br\s*\/?>/gi, '\n')
  .replace(/<\/(?:p|h[1-6]|ul|ol|table|pre)>/gi, '\n\n')
  .replace(/<\/(?:div|li|tr)>/gi, '\n')
  .replace(/<\/?(?:strong|b)>/gi, '**')
  .replace(/<\/?code>/gi, '`')
  .replace(/<[^>]*>/g, '')
  // One pass, so &amp;lt; stays the text &lt;.
  .replace(/&(?:#(\d+)|#x([0-9a-f]+)|(\w+));/gi, (m, d, x, n) => (n ? ENTITY[n.toLowerCase()] ?? m : String.fromCodePoint(Math.min(parseInt(d || x, d ? 10 : 16), 0x10ffff))))
  .replace(/^[ \t]+/gm, '')
  .replace(/^(- .*)\n+(?=- )/gm, '$1\n'));

// Atlassian Document Format.
const words = (s) => s.split('\n').flatMap((l, i) => [...(i ? [{ type: 'hardBreak' }] : []), ...(l ? [{ type: 'text', text: l }] : [])]);
const paragraph = (s) => ({ type: 'paragraph', content: words(s) });
const toAdf = (text) => ({
  type: 'doc', version: 1,
  content: blocks(text).map((b) => {
    if (b.heading) return { type: 'heading', attrs: { level: b.heading }, content: words(b.text) };
    if (b.items) return { type: b.ordered ? 'orderedList' : 'bulletList', content: b.items.map((i) => ({ type: 'listItem', content: [paragraph(i)] })) };
    if (b.rows) return paragraph(b.rows.map((r) => r.join(' | ')).join('\n'));
    if (b.code !== undefined) return { type: 'codeBlock', content: b.code ? [{ type: 'text', text: b.code }] : [] };
    return paragraph(b.text);
  }),
});
function fromAdf(doc) {
  const walk = (n) => {
    const kids = () => (n.content || []).map(walk).join('');
    if (n.type === 'text') return n.text;
    if (n.type === 'hardBreak') return '\n';
    if (['mention', 'emoji', 'status'].includes(n.type)) return (n.attrs && (n.attrs.text || n.attrs.shortName)) || '';
    if (n.type === 'inlineCard') return (n.attrs && n.attrs.url) || '';
    if (n.type === 'heading') return `\n\n## ${kids()}\n\n`;
    if (['listItem', 'taskItem'].includes(n.type)) return `- ${kids().trim().replace(/\n+/g, '\n')}\n`;
    if (['paragraph', 'codeBlock', 'bulletList', 'orderedList', 'tableRow'].includes(n.type)) return `${kids()}\n\n`;
    return kids();
  };
  return doc ? tidy(walk(doc)) : '';
}

module.exports = { toHtml, fromHtml, toAdf, fromAdf };
