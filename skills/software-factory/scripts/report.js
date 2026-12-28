'use strict';

// The report a person reads after a run. It opens with whether it is finished, so nobody has to look for it.

const { FINISHED, RELEASE, epicsOf, finishedIn, verdictOn, wholePassed } = require('./state');

const line = (s) => `- ${s.id} ${s.title} (${s.priority})`;
const section = (title, lines) => `## ${title}\n\n${lines.join('\n') || '- nothing'}\n`;

function decisions(state) {
  return state.decisions.map((d) => `- ${d.text}${d.story ? ` (${d.story})` : ''}`);
}

function verdict(state, target) {
  const w = state.judged[target];
  if (wholePassed(state, target)) return `passed (${Object.entries(w.gates).map(([g, { evidence }]) => `${g}: ${evidence}`).join('; ')})`;
  if (!w) return 'not judged yet';
  if (w.parked) return `parked, ${w.parked}`;
  const failed = Object.entries(w.gates).filter(([, g]) => g.result === 'fail');
  return failed.length ? `failed: ${failed.map(([g, { reason }]) => `${g}, ${reason}`).join('; ')}` : 'not fully judged on the current code';
}

function report(state, now) {
  const stories = Object.values(state.stories);
  const built = stories.filter((s) => FINISHED.includes(s.state));
  const open = stories.filter((s) => !FINISHED.includes(s.state));
  const person = open.filter((s) => ['parked', 'needs_info'].includes(s.state));
  const whole = Object.entries(state.judged).filter(([, w]) => w.parked);
  const why = open.length ? `${built.length} of ${stories.length} stories are integrated` : 'every story is integrated, but the release gate has not passed';
  // Reviews come after the stories, so a run that stops early must not look checked.
  const unread = built.length ? [...epicsOf(state).filter((id) => finishedIn(state, id).length && !verdictOn(state, id, 'review')).map((id) => `the code of ${id}`), ...(verdictOn(state, RELEASE, 'security') ? [] : ['security'])] : [];
  const used = state.startedAt === null ? 0 : now - state.startedAt - state.pausedMs - (state.pausedAt === null ? 0 : now - state.pausedAt);
  const ready = wholePassed(state, RELEASE);
  const integration = state.config.git.integration.replace('{run}', state.run);
  const covered = [...new Set(stories.flatMap((s) => s.requirements))].sort().map((r) => `- ${r}: ${stories.filter((s) => s.requirements.includes(r)).map((s) => `${s.id} (${s.state})`).join(', ')}`);
  return `# Factory report: ${state.run}

${ready ? `**RELEASE CANDIDATE READY** on \`${integration}\`. It is not merged to \`${state.base}\` and not deployed; a person does that.${open.length ? ` ${open.length} stories that are not a must are left out, see below.` : ''}` : `**NOT FINISHED:** ${why}.${unread.length ? ` **Not reviewed yet:** ${unread.join(', ')}.` : ''}`}

${section('Built', built.map((s) => `${line(s)}: ${String(s.commit).slice(0, 12)}`))}
${section('Not built', open.map((s) => `${line(s)}: ${s.state}${s.reason ? `, ${s.reason}` : ''}`))}
${section('Needs a person', [...(ready ? [`- review \`${integration}\` and merge it to \`${state.base}\``] : []), ...person.map((s) => `- ${s.id}: ${s.reason || 'the story is too vague to build'}`), ...whole.map(([id, w]) => `- ${id}: ${w.parked}`)])}
${section('Epics and release', [...epicsOf(state), RELEASE].map((id) => `- ${id}: ${verdict(state, id)}`))}
${section('Requirements', covered)}
${section('Cost', [`- ${state.sessions} sessions, ${(used / 3600000).toFixed(1)} hours${state.usd ? `, $${state.usd.toFixed(2)}` : ', spend not reported'}`])}
${section('Decided without you', decisions(state))}`;
}

module.exports = { report, decisions };
