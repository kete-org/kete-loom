'use strict';

// Reads files and packages without running or unpacking them to disk.
// The reverse-engineering and release-exposure-audit skills each ship this file; tests keep the copies identical.

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const MEMBER_LIMIT = 64 * 1024 * 1024;
const LIST_LIMIT = 100000;
const HEADER_LIMIT = 64 * 1024 * 1024;
const NAME_LIMIT = 1024;

function openFile(file) {
  const fd = fs.openSync(file, 'r');
  const size = fs.fstatSync(fd).size;
  return {
    size,
    read(pos, len) {
      const buf = Buffer.alloc(Math.max(0, Math.min(len, size - pos)));
      let got = 0;
      while (got < buf.length) {
        const n = fs.readSync(fd, buf, got, buf.length - got, pos + got);
        if (!n) break;
        got += n;
      }
      return buf.subarray(0, got);
    },
    close: () => fs.closeSync(fd),
  };
}

const fromBuffer = (buf) => ({ size: buf.length, read: (pos, len) => buf.subarray(pos, pos + len), close() {} });

// Every member: { name, size, read() -> Buffer }. read() throws when the member can't be read whole.
function listZip(src) {
  const from = Math.max(0, src.size - 65557), tail = src.read(from, 65557);
  const at = tail.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6]));
  if (at < 0 || at + 22 > tail.length) throw new Error('zip has no central directory');
  const count = tail.readUInt16LE(at + 10), cdSize = tail.readUInt32LE(at + 12), cdAt = tail.readUInt32LE(at + 16);
  if (count === 0xffff || cdAt === 0xffffffff) throw new Error('zip64 archives are not supported');
  if (cdSize > HEADER_LIMIT) throw new Error('zip directory is too large');
  const cd = src.read(cdAt, cdSize), out = [];
  for (let p = 0, i = 0; i < count; i++) {
    if (p + 46 > cd.length || cd.readUInt32LE(p) !== 0x02014b50) throw new Error('zip directory is damaged');
    const flags = cd.readUInt16LE(p + 8), method = cd.readUInt16LE(p + 10), packed = cd.readUInt32LE(p + 20), size = cd.readUInt32LE(p + 24), n = cd.readUInt16LE(p + 28), local = cd.readUInt32LE(p + 42);
    const name = cd.toString('utf8', p + 46, p + 46 + n);
    p += 46 + n + cd.readUInt16LE(p + 30) + cd.readUInt16LE(p + 32);
    if (n > NAME_LIMIT) throw new Error('zip has a file name that is too long');
    if (name.endsWith('/')) continue;
    out.push({
      name,
      size,
      read() {
        if (flags & 1) throw new Error('encrypted');
        if (size > MEMBER_LIMIT || packed > MEMBER_LIMIT) throw new Error('larger than 64 MB');
        const h = src.read(local, 30);
        if (h.length < 30 || h.readUInt32LE(0) !== 0x04034b50) throw new Error('damaged entry');
        const body = src.read(local + 30 + h.readUInt16LE(26) + h.readUInt16LE(28), packed);
        if (method !== 0 && method !== 8) throw new Error(`compression method ${method} is not supported`);
        const data = method === 0 ? body : zlib.inflateRawSync(body, { maxOutputLength: Math.max(1, size) });
        if (data.length !== size) throw new Error('truncated');
        return data;
      },
    });
    if (i === count - 1 && p !== cd.length) throw new Error('zip lists fewer files than it holds');
  }
  return out;
}

function listAsar(src) {
  const head = src.read(0, 16);
  if (!isAsar(head)) throw new Error('not an asar');
  const base = 8 + head.readUInt32LE(4), len = head.readUInt32LE(12);
  if (len > HEADER_LIMIT) throw new Error('asar file index is larger than 64 MB');
  if (16 + len > src.size) throw new Error('asar header is damaged');
  const out = [];
  let letters = 0;
  const walk = (node, prefix) => {
    for (const [key, v] of Object.entries((node && node.files) || {})) {
      const name = prefix + key;
      if (name.length > NAME_LIMIT || (letters += name.length) > HEADER_LIMIT) throw new Error('asar file names are too long');
      if (out.length >= LIST_LIMIT) throw new Error('too many files in asar');
      if (v.files) walk(v, `${name}/`);
      else if (!v.link) {
        const size = Number(v.size);
        out.push({
          name,
          size,
          unpacked: !!v.unpacked,
          read() {
            if (v.unpacked) throw new Error('stored outside the asar, in its .unpacked folder');
            if (size > MEMBER_LIMIT) throw new Error('larger than 64 MB');
            const data = src.read(base + Number(v.offset), size);
            if (data.length !== size) throw new Error('truncated');
            return data;
          },
        });
      }
    }
  };
  walk(JSON.parse(src.read(16, len).toString('utf8')), '');
  return out;
}

const isAsar = (b) => b.length >= 16 && b.readUInt32LE(0) === 4 && b.readUInt32LE(4) === b.readUInt32LE(8) + 4 && b.readUInt32LE(12) > 1 && b.readUInt32LE(12) <= b.readUInt32LE(8);

const MAGIC = [
  ['wasm', '\0asm'], ['dex', 'dex\n'], ['sqlite', 'SQLite format 3\0'], ['7z', '7z\xbc\xaf\x27\x1c'], ['rar', 'Rar!\x1a\x07'], ['gzip', '\x1f\x8b'], ['xz', '\xfd7zXZ\0'], ['zstd', '\x28\xb5\x2f\xfd'],
  ['cab', 'MSCF'], ['squashfs', 'hsqs'], ['uimage', '\x27\x05\x19\x56'], ['android-boot', 'ANDROID!'], ['uf2', 'UF2\n'], ['gguf', 'GGUF'], ['unity-metadata', '\xaf\x1b\xb1\xfa'], ['ole', '\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1'], ['pdf', '%PDF-'],
  ['git-lfs-pointer', 'version https://git-lfs'],
  ['png', '\x89PNG'], ['jpeg', '\xff\xd8\xff'], ['gif', 'GIF8'], ['woff', 'wOF'], ['ogg', 'OggS'], ['mp3', 'ID3'], ['icns', 'icns'], ['media', '\x1a\x45\xdf\xa3'], ['media', '\0\0\x01\0'], ['mp3', '\xff\xfb'], ['mp3', '\xff\xf3'],
];

function zipKind(names) {
  const has = (re) => names.some((n) => re.test(n));
  if (has(/^AndroidManifest\.xml$/)) return 'apk';
  if (has(/^base\/manifest\/AndroidManifest\.xml$/)) return 'aab';
  if (has(/^Payload\/[^/]+\.app\//)) return 'ipa';
  if (has(/^\[Content_Types\]\.xml$/)) return has(/^AppxManifest\.xml$/) ? 'appx' : has(/^[^/]+\.nuspec$/) ? 'nupkg' : has(/^extension\.vsixmanifest$/) ? 'vsix' : 'office-document';
  if (has(/\.dist-info\/WHEEL$/)) return 'python-wheel';
  if (has(/^META-INF\/MANIFEST\.MF$/) || has(/\.class$/)) return 'jar';
  return 'zip';
}

// What a file is, from its bytes. The name and extension are never used.
function identify(src) {
  const b = src.read(0, 4096), latin = b.toString('latin1', 0, 64);
  if (!b.length) return 'empty';
  if (latin.startsWith('\x7fELF')) return 'elf';
  if (latin.startsWith('MZ')) return peKind(b, src);
  if (b.length >= 8) {
    const m = b.readUInt32BE(0);
    if (m === 0xcafebabe) return b.readUInt32BE(4) < 45 ? 'mach-o-universal' : 'java-class';
    if (m === 0xcafebabf) return 'mach-o-universal';
    if ([0xfeedface, 0xfeedfacf, 0xcefaedfe, 0xcffaedfe].includes(m)) return 'mach-o';
  }
  if (isAsar(b)) return 'asar';
  if (src.size > 512 && src.read(src.size - 512, 4).toString('latin1') === 'koly') return 'dmg';
  if (latin.startsWith('PK\x03\x04') || latin.startsWith('PK\x05\x06')) {
    try { return zipKind(listZip(src).map((m) => m.name)); } catch { return 'zip'; }
  }
  if (latin.startsWith('!<arch>\n')) return latin.startsWith('debian-binary', 8) ? 'deb' : 'static-library';
  for (const [type, magic] of MAGIC) if (latin.startsWith(magic)) return type;
  if (/^RIFF[^]{4}(WEBP|WAVE|AVI )/.test(latin)) return 'media';
  if (/^[^]{4}ftyp/.test(latin)) return 'media';
  if (src.size > 262 && b.toString('latin1', 257, 262) === 'ustar') return 'tar';
  return b.includes(0) || !isText(b, src.size > b.length) ? 'unknown' : 'text';
}

function isText(b, cut) {
  const s = b.toString('utf8');
  return !(cut ? s.slice(0, -4) : s).includes('\ufffd') && !/[\x01-\x08\x0e-\x1a\x1c-\x1f]/.test(s);
}

function peKind(b, src) {
  if (b.length < 64) return 'dos-program';
  const pe = b.readUInt32LE(0x3c), h = src.read(pe, 264);
  if (h.length < 28 || h.toString('latin1', 0, 4) !== 'PE\0\0') return 'dos-program';
  const dirs = 24 + (h.readUInt16LE(24) === 0x20b ? 112 : 96), clr = dirs + 14 * 8;
  return h.length >= clr + 4 && h.readUInt32LE(dirs - 4) > 14 && h.readUInt32LE(clr) ? 'dotnet' : 'pe';
}

const ZIP_TYPES = new Set(['zip', 'apk', 'aab', 'ipa', 'appx', 'nupkg', 'vsix', 'office-document', 'python-wheel', 'jar']);
const NATIVE_TYPES = new Set(['elf', 'pe', 'dotnet', 'mach-o', 'mach-o-universal']);
const members = (src, type) => (type === 'asar' ? listAsar(src) : ZIP_TYPES.has(type) ? listZip(src) : null);

// Regular files under a folder, sorted, never through a link. `skipped` counts links; `unread` names what could not be listed.
function walk(root) {
  const files = [], unread = [];
  let skipped = 0, full = false;
  const visit = (dir) => {
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { unread.push({ where: path.relative(root, dir) || '.', why: e.code || e.message }); return; }
    for (const e of entries.sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) visit(p);
      else if (!e.isFile()) skipped++;
      else if (files.length < LIST_LIMIT) files.push(p);
      else if (!full) { full = true; unread.push({ where: path.relative(root, p), why: `more than ${LIST_LIMIT} files; the rest were not read` }); }
    }
  };
  visit(root);
  return { files, skipped, unread };
}

// Target names can hold line breaks and terminal codes; show them, never send them.
const printable = (s) => String(s).replace(/[\x00-\x1f\x7f-\x9f\u200b-\u200f\u2028-\u202e\u2066-\u2069]/g, (c) => `\\x${c.charCodeAt(0).toString(16).padStart(2, '0')}`);

module.exports = { ZIP_TYPES, printable, openFile, fromBuffer, identify, members, walk, NATIVE_TYPES };
