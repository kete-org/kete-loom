#!/usr/bin/env node
'use strict';

// Says what a file (or every file in a folder) is, from its bytes. Read-only; never runs or unpacks the target.
//   node triage.js <file|folder> [--json]
// Exit codes: 0 done, 2 bad usage or unreadable target.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { openFile, identify, members, walk, printable } = require('./container');

const BLOCK = 1024 * 1024;

const NEXT = {
  elf: 'native', pe: 'native', 'mach-o': 'native', 'mach-o-universal': 'native', 'static-library': 'native', wasm: 'WebAssembly',
  dotnet: '.NET', 'java-class': 'JVM', jar: 'JVM', apk: 'Android', aab: 'Android', dex: 'Android', ipa: 'Apple', asar: 'JavaScript and Electron',
  squashfs: 'firmware', uimage: 'firmware', 'android-boot': 'firmware', uf2: 'firmware', unknown: 'unknown formats',
};
const MARKS = [
  ['UPX!', 'UPX marker: the program is probably packed, so strings and imports show the packer until it is unpacked'],
  ['MEI\x0c\x0b\x0a\x0b\x0e', 'PyInstaller archive: the application is Python bytecode stored after the native loader'],
  ['---- Bun! ----', 'Bun single-file program: the application is JavaScript stored inside'],
  ['NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2:1', 'Node.js single-executable program: the application is JavaScript stored inside'],
  ['Go build ID:', 'Go program: `go version -m <file>` lists its modules'],
  ['/rustc/', 'Rust program: paths naming the compiler commit are present'],
  ['Electron Framework', 'Electron: the application is JavaScript, usually in resources/app.asar'],
];

function triage(file) {
  const src = openFile(file);
  try {
    const hash = crypto.createHash('sha256'), counts = new Array(256).fill(0), hints = [];
    let carry = Buffer.alloc(0);
    const seen = new Set();
    for (let pos = 0; pos < src.size; pos += BLOCK) {
      const b = src.read(pos, BLOCK);
      if (!b.length) break;
      hash.update(b);
      for (let i = 0; i < b.length; i++) counts[b[i]]++;
      const text = Buffer.concat([carry, b]);
      for (const [mark, hint] of MARKS) if (!seen.has(mark) && text.includes(mark, 0, 'latin1')) { seen.add(mark); hints.push(hint); }
      carry = b.subarray(-64);
    }
    const type = identify(src);
    const entropy = src.size ? Math.round(-counts.reduce((s, n) => (n ? s + (n / src.size) * Math.log2(n / src.size) : s), 0) * 100) / 100 : 0;
    if (entropy > 7.5) hints.push('High entropy: probably compressed or encrypted data, which is not proof of either');
    if (type === 'git-lfs-pointer') hints.push('This is a Git LFS pointer, not the file: fetch the real one first');
    const out = { path: file, type, bytes: src.size, sha256: hash.digest('hex'), entropy, reference: NEXT[type] || null, hints };
    try {
      const list = members(src, type);
      if (list) out.members = { count: list.length, first: list.slice(0, 40).map((m) => m.name) };
    } catch (e) { hints.push(`Its file list could not be read: ${e.message}`); }
    return out;
  } finally { src.close(); }
}

function main(argv) {
  const json = argv.includes('--json'), rest = argv.filter((a) => a !== '--json');
  if (rest.length !== 1 || rest[0].startsWith('--')) { console.error('Usage: node triage.js <file|folder> [--json]'); return 2; }
  let out;
  try {
    if (fs.statSync(rest[0]).isDirectory()) {
      const { files, skipped, unread } = walk(rest[0]);
      out = {
        path: rest[0], type: 'folder', skipped, unread,
        files: files.map((f) => {
          const name = path.relative(rest[0], f);
          try { const s = openFile(f); try { return { path: name, type: identify(s), bytes: s.size }; } finally { s.close(); } } catch (e) { return { path: name, type: 'unreadable', error: e.code || e.message }; }
        }),
      };
    } else out = triage(rest[0]);
  } catch (e) { console.error(`triage: ${e.message}`); return 2; }
  if (json) { console.log(JSON.stringify(out, null, 2)); return 0; }
  // One printed line per call, so a name in the target can't add lines of its own.
  const say = (line) => console.log(printable(line));
  if (out.type === 'folder') {
    const by = {};
    for (const f of out.files) (by[f.type] = by[f.type] || []).push(f.path);
    say(`${out.path}: ${out.files.length} files${out.skipped ? `, ${out.skipped} links or special files skipped` : ''}`);
    for (const u of out.unread) say(`  not read: ${u.where} (${u.why})`);
    for (const [type, list] of Object.entries(by).sort()) say(`  ${type} (${list.length}): ${list.slice(0, 5).join(', ')}${list.length > 5 ? ', …' : ''}`);
    return 0;
  }
  for (const line of [out.path, `  type     ${out.type}`, `  size     ${out.bytes} bytes`, `  sha256   ${out.sha256}`, `  entropy  ${out.entropy} of 8`]) say(line);
  if (out.members) say(`  members  ${out.members.count}: ${out.members.first.slice(0, 8).join(', ')}${out.members.count > 8 ? ', …' : ''}`);
  for (const h of out.hints) say(`  hint     ${h}`);
  if (out.reference) say(`  read     references/targets.md, "${out.reference}"`);
  return 0;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));
module.exports = { triage };
