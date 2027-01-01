import test from 'node:test';
import { pickConceptMemory } from '../src/client/selection-memory-score.js';
import assert from 'node:assert/strict';
import { conceptRequestFor, DEFAULT_CONCEPT_METHOD, DEFAULT_CONCEPT_PROMPT } from '../src/client/concept-generation.js';
import { buildConceptTree } from '../src/client/concept-global-tree.js';
import { applyConceptOrganization, parseConceptOrganization } from '../src/client/concept-organizer.js';
import { canonicalNodes } from '../src/client/concept-organizer.js';
import { collectConceptBranches, findAnyConceptExplanation } from '../src/client/concept-map-model.js';
import { branchPlan, prepareBranches } from '../src/client/concept-rules.js';

test('focus permits stopping without extra terms and respects a lower user maximum', () => {
  const prefs = { conceptPrompt: DEFAULT_CONCEPT_PROMPT, conceptMethod: DEFAULT_CONCEPT_METHOD };
  const focus = conceptRequestFor('增益', prefs, DEFAULT_CONCEPT_METHOD, 'focus');
  assert.equal(focus.minConcepts, 0);
  assert.equal(focus.maxConcepts, 6);
  assert.doesNotMatch(focus.method + focus.prompt, /补充并高亮|必须在 3 到/);
  assert.equal(conceptRequestFor('增益', { focusMin: 1, focusMax: 2 }, '', 'focus').maxConcepts, 2);
  assert.equal(conceptRequestFor('增益', prefs, '', 'explore').minConcepts, 5);
});

test('mathematical case survives markup, lookup and tree building', () => {
  const text = '{{概念|K}}{{概念|k}}{{概念|PID}}{{概念|pid}}';
  assert.deepEqual(collectConceptBranches(text).map(x => x.name), ['K', 'k', 'PID']);
  const board = makeBoard(text, [['K','常数'],['k','变量'],['pid','控制']]);
  assert.equal(findAnyConceptExplanation(board, 'K').answer.text, '常数');
  assert.equal(pickConceptMemory([{kind:'concept',term:'k',answer:'变量'}], 'K'), null);
  assert.equal(findAnyConceptExplanation(board, 'PID').answer.text, '控制');
  assert.equal(buildConceptTree(board, 'root', 6, 'r').children.length, 3);
});

function makeBoard(text, pairs) {
  const entries = [{ role: 'answer', id: 'r', text }];
  for (const [name, meaning] of pairs) {
    entries.push({ role: 'question', id: 'q'+name, parentId:'r', text:'解释「'+name+'」' },
      { role: 'answer', id: 'a'+name, parentId: 'q'+name, text: meaning });
  }
  return { entries };
}

test('aliases keep original text and branches without duplicating aliases', () => {
  const board = makeBoard('{{概念|拉氏变换}}{{概念|拉普拉斯变换}}{{概念|未知}}', [
    ['拉普拉斯变换','定义'],['拉氏变换','简称，见{{概念|积分}}'],['积分','求和'],
  ]);
  const original = JSON.stringify(board.entries);
  const assignments = [{ name:'拉氏变换', aliasOf:'拉普拉斯变换' }, { name:'拉普拉斯变换', group:'数学基础' }];
  board.conceptOrganization = { assignments };
  const tree = buildConceptTree(board,'问题',6,'r','question');
  const cards = canonicalNodes(tree).slice(1);
  assert.deepEqual(cards.map(c => c.name), ['拉普拉斯变换','积分']);
  assert.equal(board.conceptOrganization.assignments[1].group,'数学基础');
  assert.equal(JSON.stringify(board.entries), original);
  board.conceptOrganization = null;
  assert.equal(buildConceptTree(board,'问题',6,'r','question').children.length,2);
});

test('invalid alias chains are not proposed', () => {
  const list = [{name:'A',aliasOf:'B'}, {name:'B',aliasOf:'A'}, {name:'C',aliasOf:'X'}];
  const result = parseConceptOrganization(JSON.stringify(list.map(item => ({...item,parent:'root'}))));
  assert.ok(result.concepts.every(item => !item.aliasOf));
});

test('incremental organization retains confirmed placements as new children appear', () => {
  const board = makeBoard('{{概念|A}}{{概念|B}}{{概念|D}}', [
    ['A','{{概念|C}}'],['B','{{概念|C}}'],['C','third'],['D','new'],
  ]);
  const tree = buildConceptTree(board,'root',6,'r');
  const result = applyConceptOrganization(tree,[{ name:'C',parent:'B' }]);
  assert.equal(result.tree.children.find(n=>n.name==='B').children[0].name,'C');
  assert.ok(result.tree.children.some(n=>n.name==='D'));
  assert.equal(canonicalNodes(result.tree).filter(c=>c.name==='C').length,1);
});

test('focus keeps needed words, never invents a list and supports zero', () => {
  const text = '有{{概念|A}}、{{概念|B}}。\n【概念分支】\n- C — 额外';
  const plan = branchPlan(null, {focusMax:1}, 'focus');
  assert.equal(prepareBranches(text, plan).text,'有{{概念|A}}、B。');
  assert.equal(prepareBranches(text, {...plan,max:0}).text,'有A、B。');
  assert.deepEqual(prepareBranches('仅一句话。',plan).branches,[]);
});

test('exploration can supply five branches without body markers, avoiding other branches and aliases', () => {
  const board={ entries:[{role:'answer',text:'{{概念|旧词}}'}],conceptOrganization:{assignments:[{name:'别名',aliasOf:'旧词'}]} };
  const plan = branchPlan(board,{focusMax:1,exploreMax:5},'explore','自身');
  const body='解释。\n【探索拓展】\n- 旧词\n- 别名\n- 自身\n- A\n- B\n- C';
  const answer = prepareBranches(body,plan,'- D\n- D\n- E\n- F');
  assert.deepEqual(collectConceptBranches(answer.text,[],Infinity,{markersOnly:true}).map(c=>c.name),['A','B','C','D','E']);
  const core=prepareBranches('{{概念|旧词}}'+body,plan,'- D\n- E');
  assert.deepEqual(core.branches.map(c=>c.name),['旧词','A','B','C','D']);
  assert.equal(collectConceptBranches(core.text,[]).length,5);
});
