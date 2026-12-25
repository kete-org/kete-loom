'use strict';

// Keeps one run on disk. events.jsonl is the record: append-only, one event a line, each holding the hash of
// the one before. state.json is a copy for reading and can be rebuilt from it at any time.

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { apply } = require('./state');

const LOCK_WAIT_MS = 10000;
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const hash = (s) => crypto.createHash('sha256').update(s).digest('hex');
// Windows refuses to open or replace a file for a moment while another process has it open.
const busy = (e) => process.platform === 'win32' && ['EPERM', 'EACCES', 'EBUSY'].includes(e.code);

function whileBusy(fn) {
  for (let tries = 0; ; tries++) {
    try {
      return fn();
    } catch (e) {
      if (!busy(e) || tries > 50) throw e;
      sleep(20);
    }
  }
}

function readIfThere(file) {
  try {
    return whileBusy(() => fs.readFileSync(file));
  } catch (e) {
    if (e.code === 'ENOENT') return null;
    throw e;
  }
}

function writeAtomic(file, text) {
  const tmp = `${file}.${process.pid}.tmp`;
  const fd = fs.openSync(tmp, 'w');
  try {
    fs.writeSync(fd, text);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  whileBusy(() => fs.renameSync(tmp, file));
}

// True when the process that wrote the lock is gone.
// shortcut: a lock from another machine is never taken over, add a heartbeat if runs share a network disk
function isDead(raw, file) {
  let held;
  try {
    held = JSON.parse(raw);
  } catch {
    // Damaged, for example by a power cut. Leave it a while in case its owner is still there.
    const stat = fs.statSync(file, { throwIfNoEntry: false });
    return Boolean(stat) && Date.now() - stat.mtimeMs > LOCK_WAIT_MS / 2;
  }
  if (held.host && held.host !== os.hostname()) return false;
  try {
    process.kill(held.pid, 0);
    return false;
  } catch (e) {
    return e.code === 'ESRCH';
  }
}

function withLock(dir, fn) {
  const file = path.join(dir, 'lock');
  const breaker = path.join(dir, 'lock.break');
  const mine = `${file}.${process.pid}`;
  fs.writeFileSync(mine, JSON.stringify({ pid: process.pid, host: os.hostname() }));
  // Linking a finished file means a lock is never seen half written, even if its owner is killed.
  const create = (f) => {
    try {
      fs.linkSync(mine, f);
      return true;
    } catch (e) {
      if (e.code === 'EEXIST' || busy(e)) return false;
      throw e;
    }
  };
  const until = Date.now() + LOCK_WAIT_MS;
  try {
    acquire();
  } finally {
    fs.rmSync(mine, { force: true });
  }
  try {
    return fn();
  } finally {
    whileBusy(() => fs.unlinkSync(file));
  }

  function acquire() {
    while (!create(file)) {
      if (Date.now() > until) throw new Error(`another process holds ${file}; if none is running, delete it${fs.existsSync(breaker) ? ` and ${breaker}` : ''}`);
      const raw = readIfThere(file);
      // Only one process may remove a dead lock, and it looks again first: the lock may be a new one by now.
      if (raw && isDead(raw, file) && create(breaker)) {
        try {
          const again = readIfThere(file);
          if (again && isDead(again, file)) whileBusy(() => fs.unlinkSync(file));
        } finally {
          whileBusy(() => fs.unlinkSync(breaker));
        }
        continue;
      }
      sleep(15);
    }
  }
}

function openStore(dir) {
  fs.mkdirSync(dir, { recursive: true });
  const log = path.join(dir, 'events.jsonl');
  const stateFile = path.join(dir, 'state.json');

  // `cut` is the number of bytes after the last whole line: a write that never finished.
  function load() {
    const raw = readIfThere(log) || Buffer.alloc(0);
    const end = raw.lastIndexOf(10) + 1;
    const events = [];
    let state = null;
    let prev = '';
    raw.subarray(0, end).toString('utf8').split('\n').slice(0, -1).forEach((line, i) => {
      try {
        const { hash: own, ...rest } = JSON.parse(line);
        if (rest.prev !== prev || hash(JSON.stringify(rest)) !== own) throw new Error('it does not match its hash');
        state = apply(state, rest);
        prev = own;
        events.push(rest);
      } catch (e) {
        throw new Error(`${log} line ${i + 1} was changed or damaged (${e.message}). Restore the file from a backup or start a new run`);
      }
    });
    return { state, events, prev, end, cut: raw.length - end };
  }

  const save = (state) => writeAtomic(stateFile, `${JSON.stringify(state, null, 2)}\n`);
  const dropCut = ({ end, cut }) => cut && fs.truncateSync(log, end);

  // Runs decide(state) under the lock and records the events it returns: all of them, or none if one is refused.
  function transact(decide) {
    return withLock(dir, () => {
      const loaded = load();
      let { state, prev } = loaded;
      let text = '';
      const added = [];
      for (const e of decide(state)) {
        const event = JSON.parse(JSON.stringify({ seq: loaded.events.length + added.length + 1, at: Date.now(), ...e, prev }));
        state = apply(state, event);
        prev = hash(JSON.stringify(event));
        text += `${JSON.stringify({ ...event, hash: prev })}\n`;
        added.push(event);
      }
      dropCut(loaded);
      if (added.length) {
        const fd = fs.openSync(log, 'a');
        try {
          fs.writeSync(fd, text);
          fs.fsyncSync(fd);
        } finally {
          fs.closeSync(fd);
        }
        save(state);
      }
      return { state, events: added };
    });
  }

  function rebuild() {
    return withLock(dir, () => {
      const loaded = load();
      dropCut(loaded);
      save(loaded.state);
      return loaded;
    });
  }

  return { dir, load, transact, rebuild };
}

module.exports = { openStore, writeAtomic };
