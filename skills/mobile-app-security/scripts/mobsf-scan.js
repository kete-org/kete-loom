#!/usr/bin/env node
'use strict';

// Runs MobSF's scanners in throwaway Docker containers with no network, so nothing leaves this computer.
//   node mobsf-scan.js source <folder>   [--out <file.json>] [--timeout <minutes>]   source code, with mobsfscan
//   node mobsf-scan.js app <app file>    [--out <file.json>] [--timeout <minutes>]   built app, with MobSF
// It never downloads the images: if one is missing it prints the pull command and stops.
// Files go in through stdin, not a mounted folder: Docker Desktop and Colima show an unshared folder as
// empty, and the scanner then reports a clean result for zero files.
// Without --out the result goes to a new temporary folder. Read it with mobsf-report.js.
// Exit codes: 0 scanned (findings or not), 2 not scanned.

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const IMAGES = { source: 'opensecurity/mobsfscan:latest', app: 'opensecurity/mobile-security-framework-mobsf:latest' };
const APP_TYPES = ['.apk', '.apks', '.xapk', '.aab', '.jar', '.aar', '.so', '.ipa', '.dylib', '.a', '.zip', '.appx'];
const CODE = ['.java', '.kt', '.swift', '.m', '.js', '.jsx', '.ts', '.tsx', '.mjs', '.cjs', '.vue', '.svelte'];
const CONFIG = ['.xml', '.plist', '.json', '.html', '.htm', '.entitlements'];
// Languages mobile apps are written in that mobsfscan has no rules for.
const UNREAD = { '.dart': 'Dart', '.cs': 'C#', '.c': 'C', '.cc': 'C++', '.cpp': 'C++', '.mm': 'Objective-C++' };
const SKIP_DIRS = new Set(['.git', 'node_modules', 'Pods', 'Carthage', 'build', '.gradle', '.dart_tool', 'DerivedData']);

function docker(args, opts = {}) {
  const r = spawnSync('docker', args, { maxBuffer: 1024 * 1024 * 1024, ...opts });
  if (r.error && r.error.code === 'ENOENT') throw new Error('Docker is not installed');
  if (r.error && r.error.code === 'ETIMEDOUT') throw new Error('the scan took too long; raise --timeout');
  if (r.error) throw r.error;
  return { status: r.status, out: r.stdout ? r.stdout.toString('utf8') : '', err: r.stderr ? r.stderr.toString('utf8') : '' };
}

function imageDigest(image, run) {
  const r = run(['image', 'inspect', image, '--format', '{{if .RepoDigests}}{{index .RepoDigests 0}}{{else}}{{.Id}}{{end}}']);
  if (r.status === 0) return r.out.trim();
  if (/cannot connect|daemon/i.test(r.err)) throw new Error('Docker is not running');
  throw new Error(`${image} is not on this computer. After the user agrees to the download: docker pull ${image}`);
}

function listSource(root) {
  const files = [], unread = {}, notes = [];
  let code = 0;
  const walk = (rel) => {
    for (const e of fs.readdirSync(path.join(root, rel), { withFileTypes: true })) {
      const r = rel ? `${rel}/${e.name}` : e.name, ext = path.extname(e.name).toLowerCase();
      if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) walk(r); continue; }
      if (!e.isFile()) continue;
      if (e.name === '.mobsf') notes.push(`${r} (rules and paths the project ignores) was not applied`);
      if (UNREAD[ext]) unread[UNREAD[ext]] = (unread[UNREAD[ext]] || 0) + 1;
      if (CODE.includes(ext)) code++;
      if (CODE.includes(ext) || CONFIG.includes(ext)) files.push(`./${r}`);
    }
  };
  walk('');
  return { files, code, unread, notes };
}

function scanSource(root, { minutes, run = docker }) {
  const { files, code, unread, notes } = listSource(root);
  if (!code) {
    const other = Object.keys(unread);
    throw new Error(`no code mobsfscan can read in ${root}${other.length ? ` (found ${other.join(', ')}); scan the built app instead` : ''}`);
  }
  const digest = imageDigest(IMAGES.source, run);
  const tar = spawnSync('tar', ['-c', '-f', '-', '--null', '-T', '-'], { cwd: root, input: files.join('\0') + '\0', maxBuffer: 1024 * 1024 * 1024, env: { ...process.env, COPYFILE_DISABLE: '1' } });
  if (tar.error || tar.status !== 0) throw new Error(`could not pack the source: ${tar.error ? tar.error.message : tar.stderr.toString().trim()}`);
  const script = 'mkdir /w && tar -x -f - -C /w && echo "files=$(find /w -type f | wc -l)" >&2 && exec mobsfscan --json /w';
  const r = run(['run', '--rm', '-i', '--network', 'none', '--entrypoint', 'sh', IMAGES.source, '-c', script], { input: tar.stdout, timeout: minutes * 60000 });
  const arrived = Number((r.err.match(/files=\s*(\d+)/) || [])[1]);
  if (arrived !== files.length) throw new Error(`the scanner saw ${arrived || 0} of ${files.length} files: ${r.err.trim().slice(-300)}`);
  return { report: parse(r.out, r.err), scan: { kind: 'source', image: digest, files: files.length, codeFiles: code, unread, notes } };
}

function parse(out, err) {
  try { return JSON.parse(out); } catch { throw new Error(`the scanner returned no report: ${(err || out).trim().slice(-300)}`); }
}

function pause(ms) { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); }

function scanApp(file, { minutes, run = docker, wait = pause }) {
  const ext = path.extname(file).toLowerCase();
  if (!APP_TYPES.includes(ext)) throw new Error(`MobSF does not read ${ext || 'files without an extension'}; use one of ${APP_TYPES.join(' ')}`);
  const bytes = fs.readFileSync(file), md5 = crypto.createHash('md5').update(bytes).digest('hex');
  const digest = imageDigest(IMAGES.app, run);
  const name = `kete-mobsf-${crypto.randomBytes(6).toString('hex')}`, deadline = Date.now() + minutes * 60000;
  const left = () => { const ms = deadline - Date.now(); if (ms <= 0) throw new Error('the scan took too long; raise --timeout'); return ms; };
  const inside = (script, opts = {}) => run(['exec', '-i', name, 'sh', '-c', script], { timeout: left(), ...opts });
  const api = 'curl -s -H "Authorization: $MOBSF_API_KEY"', url = 'http://127.0.0.1:8000/api/v1';
  // The value is passed through the environment, not the command line, where other programs could read it.
  const env = { ...process.env, MOBSF_API_KEY: crypto.randomBytes(32).toString('hex') };
  const started = run(['run', '-d', '--rm', '--name', name, '--network', 'none', '--security-opt', 'no-new-privileges', '-e', 'MOBSF_API_KEY', '-e', 'MOBSF_API_ONLY=1', '-e', 'MOBSF_DOMAIN_MALWARE_SCAN=0', IMAGES.app], { env });
  if (started.status !== 0) throw new Error(`MobSF did not start: ${started.err.trim().slice(-300)}`);
  try {
    if (inside(`cat > /tmp/app${ext}`, { input: bytes }).status !== 0) throw new Error('could not copy the app into the container');
    while (inside('curl -s -o /dev/null http://127.0.0.1:8000/').status !== 0) wait(2000);
    const up = inside(`${api} -F file=@/tmp/app${ext} ${url}/upload`), sent = parse(up.out, up.err);
    if (sent.hash !== md5) throw new Error(`MobSF refused the file: ${sent.error || 'the upload arrived changed'}`);
    const r = inside(`${api} -d hash=${md5} ${url}/scan`), report = parse(r.out, r.err);
    if (report.error || !report.app_name && !report.file_name) throw new Error(`MobSF could not scan it: ${report.error || 'empty report'}`);
    return { report, scan: { kind: 'app', image: digest, sha256: crypto.createHash('sha256').update(bytes).digest('hex') } };
  } finally {
    run(['stop', '-t', '1', name]);
  }
}

function main(argv) {
  const args = [...argv], take = (flag, fallback) => { const i = args.indexOf(flag); return i < 0 ? fallback : args.splice(i, 2)[1]; };
  const out = take('--out'), minutes = Number(take('--timeout', 15)), [kind, target] = args;
  if (!IMAGES[kind] || !target || args.length !== 2 || !(minutes > 0)) {
    console.error('Usage: node mobsf-scan.js source <folder> | app <app file>  [--out <file.json>] [--timeout <minutes>]');
    return 2;
  }
  // Ctrl-C also reaches the docker command; staying alive lets the finally block stop the container.
  process.on('SIGINT', () => {});
  try {
    const stat = fs.statSync(target);
    if (stat.isDirectory() !== (kind === 'source')) throw new Error(kind === 'source' ? 'source needs a folder' : 'app needs a single file');
    const { report, scan } = (kind === 'source' ? scanSource : scanApp)(path.resolve(target), { minutes });
    const file = out || path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mobsf-')), `${kind}.json`);
    // The report can quote secrets found in the app, so only this user may read it.
    fs.writeFileSync(file, JSON.stringify({ kete: { ...scan, target: path.basename(target), date: new Date().toISOString() }, report }), { mode: 0o600 });
    console.log(`Scanned ${kind === 'source' ? `${scan.files} files` : path.basename(target)} with no network. Report: ${file}`);
    return 0;
  } catch (e) {
    console.error(`Not scanned: ${e.message}`);
    return 2;
  }
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));

module.exports = { scanSource, scanApp, listSource };
