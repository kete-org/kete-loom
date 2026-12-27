'use strict';

// Requests to a tracker or wiki in the cloud. Tokens come from the environment, go to one fixed host, and are never
// part of an error. An outage has the code TRACKER_DOWN, so the caller can go on with what it knows.

const TIMEOUT = 30000;
const WAITS = [1000, 4000];
const down = (message) => Object.assign(new Error(message), { code: 'TRACKER_DOWN' });

function need(env, names) {
  const missing = names.filter((n) => !env[n]);
  if (missing.length) throw new Error(`set ${missing.join(' and ')} in your environment`);
  // A line break in a token would end up in fetch's own error message.
  const broken = names.filter((n) => /[^\x21-\x7e]/.test(env[n]));
  if (broken.length) throw new Error(`${broken.join(' and ')} has a space, line break or other character that does not belong there`);
  return names.map((n) => env[n]);
}
// These names end up in a URL that receives a token.
function name(value, what) {
  if (!/^[A-Za-z0-9][A-Za-z0-9-]{0,62}$/.test(value || '')) throw new Error(`${what} must be a plain name, such as "contoso"`);
  return value;
}
const basic = (user, token) => `Basic ${Buffer.from(`${user}:${token}`).toString('base64')}`;

function client({ service, base, auth, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
  // `again` marks a POST that changes nothing or may safely run twice.
  return async function request(method, path, body, { type = 'application/json', headers = {}, again = method !== 'POST', full = false, missing = false } = {}) {
    for (let tries = 0; ; tries++) {
      let res = null;
      let text = '';
      try {
        // Never follow a redirect: it would carry the token to another place.
        res = await fetch(base + path, { method, redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT), headers: { Accept: 'application/json', Authorization: auth, ...(body === undefined ? {} : { 'Content-Type': type }), ...headers }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
        text = await res.text();
      } catch (e) {
        if (again && tries < WAITS.length) {
          await sleep(WAITS[tries]);
          continue;
        }
        throw down(`${service} cannot be reached (${(e.cause && e.cause.code) || e.name})`);
      }
      const { status } = res;
      if (status === 429 || status >= 500) {
        if ((again || status === 429) && tries < WAITS.length) {
          await sleep(Math.min(Number(res.headers.get('retry-after')) * 1000 || WAITS[tries], 60000));
          continue;
        }
        throw down(`${service} answered ${status}`);
      }
      // Azure DevOps shows a sign-in page instead of refusing a bad token.
      if (status === 401 || status === 203 || (status >= 300 && status < 400)) throw new Error(`${service} did not accept the sign-in; check the token in your environment`);
      if (status === 404 && missing) return null;
      if (status === 409 || status === 412) throw Object.assign(new Error(`${service}: changed since it was read`), { code: 'CONFLICT' });
      if (status >= 400) throw new Error(`${service} refused ${method} ${path.split('?')[0]} (${status}): ${text.replace(/\s+/g, ' ').slice(0, 400)}`);
      const data = text ? JSON.parse(text) : null;
      return full ? { data, headers: res.headers } : data;
    }
  };
}

module.exports = { client, need, name, basic };
