'use strict';

// Runs one headless agent and collects what it printed. The prompt goes in on stdin, so it never shows in a process list.

const { spawn, spawnSync } = require('child_process');

// The agent and everything it started.
function killTree(child) {
  if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F']);
  else {
    try {
      process.kill(-child.pid, 'SIGKILL');
    } catch (e) {
      if (e.code !== 'ESRCH') throw e;
    }
  }
}

function runProcess(file, args, { cwd, env, input = '', minutes, signal }) {
  return new Promise((resolve, reject) => {
    if (signal && signal.aborted) return resolve({ code: null, stdout: '', stderr: '', timedOut: false });
    const child = spawn(file, args, { cwd, env, stdio: ['pipe', 'pipe', 'pipe'], detached: process.platform !== 'win32' });
    let [stdout, stderr, timedOut] = ['', '', false];
    child.stdout.setEncoding('utf8').on('data', (d) => (stdout += d));
    child.stderr.setEncoding('utf8').on('data', (d) => (stderr = (stderr + d).slice(-20000)));
    const stop = () => killTree(child);
    const timer = setTimeout(() => {
      timedOut = true;
      stop();
    }, minutes * 60000);
    if (signal) signal.addEventListener('abort', stop, { once: true });
    const done = () => {
      clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', stop);
    };
    child.on('error', (e) => {
      done();
      reject(e);
    });
    child.on('close', (code) => {
      done();
      resolve({ code, stdout, stderr, timedOut });
    });
    child.stdin.on('error', () => {}); // The agent may exit before it has read the prompt; its exit code says so.
    child.stdin.end(input);
  });
}

function version(file) {
  const r = spawnSync(file, ['--version'], { encoding: 'utf8', timeout: 20000 });
  if (r.error || r.status !== 0) throw new Error(`${file} does not run here (${r.error ? r.error.code : `exit ${r.status}`}); install it and sign in first`);
  return r.stdout.trim().split('\n')[0];
}

// Worth waiting for, unlike a real failure.
const LIMITED = /rate.?limit|usage limit|overloaded|too many requests|\b(?:429|529)\b/i;

module.exports = { runProcess, version, LIMITED };
