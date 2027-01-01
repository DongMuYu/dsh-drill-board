import { conceptKey } from './concept-study.js';
import { modeCounts } from './concept-generation.js';
import { extractConceptMarkers, restrictConceptMarkers } from './concept-markup.js';
import { splitConceptBranches } from './concept-branches.js';
import { collectConceptBranches } from './concept-map-model.js';

export function branchPlan(board, prefs, mode, term = '') {
  const known = new Map();
  const remember = name => { if (name) known.set(conceptKey(name), name); };
  for (const entry of board?.entries || []) {
    if (entry.role === 'answer') {
      for (const version of [entry, ...(entry.versions || [])]) {
        for (const branch of collectConceptBranches(version.text, [], Infinity, { markersOnly: version.explicitConcepts })) remember(branch.name);
      }
    } else remember(/^解释「(.+)」$/.exec(entry.text)?.[1]);
  }
  for (const row of board?.conceptOrganization?.assignments || []) {
    remember(row.name);
    remember(row.aliasOf);
  }
  const { min, max } = modeCounts(prefs, mode);
  const explore = mode === 'explore';
  const instructions = [
    '后续概念共 ' + min + ' 到 ' + max + ' 个，以下规则优先于模板中的分支要求。不要把当前概念本身列为分支。',
    explore
      ? '探索拓展：正文中出现的概念用 {{概念|术语}} 标注。末尾另起一行写【探索拓展】，每行写「- 概念名 — 与当前内容的关系」。即使正文没提及，也必须从前置知识、应用、对比、进阶方向补足下限。正文和列表合并去重计数。'
      : '专注学习：尽量少引入新概念，仅在正文首次用到必要术语时用 {{概念|术语}} 标注。不要另列拓展。' + (min === 0 ? '不需要新术语时可以为零，禁止凑数。' : '下限内只引入解释所需的知识。'),
    '优先选择整棵树未出现的新方向，不要改名重复；绕不开的核心概念可照常标注。已有概念：' + [...known.values()].join('、').slice(-2400),
  ].join('\n');
  return { min, max, explore, known, term: conceptKey(term), instructions };
}

// Bound only this new answer. The stored tree never changes when switching modes.
export function prepareBranches(text, plan, supplement = '') {
  const { body, concepts } = splitConceptBranches(text);
  const selected = new Map();
  const add = item => {
    const key = conceptKey(item.name);
    if (key && key !== plan.term && !selected.has(key) && selected.size < plan.max) selected.set(key, item);
  };
  const reasons = new Map(concepts.map(c => [conceptKey(c.name), c.why]));
  for (const name of extractConceptMarkers(body)) add({ name, why: reasons.get(conceptKey(name)) });
  const prose = restrictConceptMarkers(body, selected);
  if (plan.explore) {
    const extras = concepts.concat(splitConceptBranches('【探索拓展】\n' + supplement.replace(/^.*【(?:探索拓展|概念分支)】/, '')).concepts);
    for (const item of extras) if (!plan.known.has(conceptKey(item.name))) add(item);
    for (const item of extras) if (selected.size < plan.min) add(item);
  }
  const branches = [...selected.values()];
  const lines = branches.filter(item => plan.explore || item.why).map(item => '- ' + item.name + (item.why ? ' — ' + item.why : ''));
  const section = plan.explore ? '【探索拓展】' : '【概念分支】';
  return { text: lines.length ? prose + '\n\n' + section + '\n' + lines.join('\n') : prose, branches };
}
