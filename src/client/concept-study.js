import { readJson, writeJson } from './util.js';

export const studyModes = ['focus', 'explore'];

export function studyMode(id) {
  const saved = readJson('dsh.drill.study.' + id, {});
  return studyModes.includes(saved.mode) ? saved.mode : 'focus';
}

export function saveStudyMode(id, mode) {
  writeJson('dsh.drill.study.' + id, { mode });
}

export function explanationVersions(answer) {
  if (!answer) return [];
  return [answer, ...(answer.versions || [])].map((entry, index) => ({
    index, text: entry.text, explicitConcepts: entry.explicitConcepts,
    studyMode: entry.studyMode || (entry.text.includes('【探索拓展】') ? 'explore' : 'focus'),
  }));
}

export function displayedVersion(answer, mode, choices) {
  const all = explanationVersions(answer);
  const matching = all.filter(item => item.studyMode === mode);
  return matching.find(item => item.index === choices[answer.id + ':' + mode])
    || matching.at(-1) || all.at(-1);
}

// Keep mathematical symbols case sensitive, including indexed variables.
export function conceptKey(value) {
  const name = String(value ?? '').trim().replace(/\s+/g, ' ');
  return /^\p{L}$/u.test(name) || /^[a-zA-Z](?:$|[^a-zA-Z])/.test(name) || /[=^_()\\]/.test(name) ? name : name.toLowerCase();
}
