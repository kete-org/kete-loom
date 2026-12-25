'use strict';

// The report a person reads after a run. It opens with what is not finished, so nobody has to look for it.

const { FINISHED } = require('./state');

const line = (s) => `- ${s.id} ${s.title} (${s.priority})`;
const section = (title, lines) => `## ${title}\n\n${lines.join('\n') || '- nothing'}\n`;

function decisions(state) {
  return state.decisions.map((d) => `- ${d.text}${d.story ? ` (${d.story})` : ''}`);
}

function report(state, now) {
  const stories = Object.values(state.stories);
  const built = stories.filter((s) => FINISHED.includes(s.state));
  const open = stories.filter((s) => !FINISHED.includes(s.state));
  const person = open.filter((s) => ['parked', 'needs_info'].includes(s.state));
  const why = open.length ? `${built.length} of ${stories.length} stories are integrated` : 'every story is integrated, but the release gate has not passed';
  const used = state.startedAt === null ? 0 : now - state.startedAt - state.pausedMs - (state.pausedAt === null ? 0 : now - state.pausedAt);
  return `# Factory report: ${state.run}

**NOT FINISHED:** ${why}.

${section('Built', built.map((s) => `${line(s)}: ${String(s.commit).slice(0, 12)}`))}
${section('Not built', open.map((s) => `${line(s)}: ${s.state}${s.reason ? `, ${s.reason}` : ''}`))}
${section('Needs a person', person.map((s) => `- ${s.id}: ${s.reason || 'the story is too vague to build'}`))}
${section('Cost', [`- ${state.sessions} sessions, ${(used / 3600000).toFixed(1)} hours${state.usd ? `, $${state.usd.toFixed(2)}` : ', spend not reported'}`])}
${section('Decided without you', decisions(state))}`;
}

module.exports = { report, decisions };
