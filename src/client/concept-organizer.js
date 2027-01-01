import { conceptKey as normalizeName } from './concept-study.js';
/**
 * Manual concept-graph organization.
 *
 * The model only chooses a parent among concepts that already mention a given
 * concept. It cannot invent concepts, rewrite explanations or add board
 * entries. This module is free of React/DOM imports so the prompt, parser and
 * application validation can be unit-tested in Node.
 */
import { stripHighlightMarkers } from './concept-markup.js';
import { populateReferenceLeaves } from './concept-global-tree.js';

export function canonicalNodes(tree) {
  if (!tree) return [];
  const nodes = [];
  function visit(node) {
    nodes.push(node);
    for (const child of node.children || []) visit(child);
  }
  visit(tree);
  return nodes;
}

function summaryOf(text, limit) {
  const plain = stripHighlightMarkers(String(text === undefined || text === null ? '' : text))
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[*_>#|~]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return plain.length > limit ? plain.slice(0, limit) + '…' : plain;
}

/** Stable signature of the canonical concept set and explanation content. */
export function conceptTreeSignature(tree) {
  if (!tree) return '';
  return canonicalNodes(tree)
    .map((node) => [node.name, node.answerId || '', String(node.meaning || '').length].join('|'))
    .join('\n');
}

// Mention sources provide context for the model, alongside the original topic.
export function buildConceptOrganizerPrompt(tree) {
  const nodes = canonicalNodes(tree);
  if (nodes.length === 0) return '';
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const lines = [];
  for (const node of nodes) {
    if (node.id === 'root') continue;
    const allowed = [];
    for (const source of node.incoming || []) {
      if (source && typeof source.fromName === 'string' && source.fromName.trim() !== '' && !allowed.includes(source.fromName)) {
        allowed.push(source.fromName);
      }
    }
    if (allowed.length === 0) {
      const parent = byId.get(node.parentId);
      if (parent) allowed.push(parent.name);
    }
    if (allowed.length === 0) continue;
    const currentParent = byId.get(node.parentId);
    lines.push(JSON.stringify({
      name: node.name,
      summary: summaryOf(node.meaning, 180),
      currentParent: currentParent ? currentParent.name : '',
      parents: allowed,
    }));
  }
  return [
    '请重新整理这张概念图的主干结构。只调整已有概念之间的父子关系，不新增、不删除、不改名，也不要重新解释概念。',
    '学习主题：' + tree.name + '。每行是已学概念及解释摘要，parents 是原文引用来源。保留 name，parent 从学习主题或其他已有概念中选择。优先依据来源，允许按知识关系调整，避免循环。',
    '目标是让主干更清晰、更符合理解顺序：较基础/较一般的概念放在上游；同类概念可并列在根下，避免把学习先后当成从属关系；同一父节点下用 order 表示阅读顺序（从 1 开始）。',
    'group 填写简短的主题分类，同类用同名；结合主题和定义判断同义词、缩写和译名，仅当含义相同时用 aliasOf 合并到已有标准名。拿不准则保留独立节点。上下位、相关术语或不同数学符号不能合并。不要串联别名。只输出严格 JSON：{"concepts":[{"name":"概念名","parent":"父概念名","order":1,"group":"主题","aliasOf":""}]}。每个概念输出一条。',
    '根概念（根卡片）不需要输出。',
    lines.join('\n'),
  ].join('\n\n');
}

function extractJson(text) {
  const source = String(text === undefined || text === null ? '' : text).replace(/```(?:json)?/gi, '').trim();
  const objectStart = source.indexOf('{');
  const objectEnd = source.lastIndexOf('}');
  if (objectStart !== -1 && objectEnd > objectStart) {
    try { return JSON.parse(source.slice(objectStart, objectEnd + 1)); } catch (error) { /* try array below */ }
  }
  const arrayStart = source.indexOf('[');
  const arrayEnd = source.lastIndexOf(']');
  if (arrayStart !== -1 && arrayEnd > arrayStart) {
    try { return JSON.parse(source.slice(arrayStart, arrayEnd + 1)); } catch (error) { /* invalid */ }
  }
  return null;
}

export function parseConceptOrganization(raw) {
  const parsed = extractJson(raw);
  if (parsed === null) return { concepts: [], error: 'invalid-json' };
  const list = Array.isArray(parsed)
    ? parsed
    : (Array.isArray(parsed.concepts) ? parsed.concepts : (Array.isArray(parsed.nodes) ? parsed.nodes : null));
  if (!Array.isArray(list)) return { concepts: [], error: 'missing-concepts' };
  const concepts = [];
  const seen = new Set();
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const name = String(item.name === undefined || item.name === null ? '' : item.name).trim();
    const parent = String(item.parent === undefined || item.parent === null ? '' : item.parent).trim();
    const key = normalizeName(name);
    if (name === '' || parent === '' || key === '' || seen.has(key)) continue;
    seen.add(key);
    const order = typeof item.order === 'number' && Number.isFinite(item.order)
      ? item.order
      : (typeof item.order === 'string' && item.order.trim() !== '' && Number.isFinite(Number(item.order)) ? Number(item.order) : null);
    const group = typeof item.group === 'string' ? item.group.trim().slice(0, 36) : '';
    const aliasOf = typeof item.aliasOf === 'string' ? item.aliasOf.trim() : '';
    concepts.push({ name, parent, order, group, aliasOf });
  }
  const targets = new Set(concepts.filter(item => !item.aliasOf).map(item => item.name));
  for (const item of concepts) {
    if (!targets.has(item.aliasOf)) item.aliasOf = '';
  }
  return concepts.length === 0
    ? { concepts: [], error: 'empty-concepts' }
    : { concepts, error: '' };
}

// Keep original mentions as cross-links even when the learning order changes.
export function applyConceptOrganization(tree, assignments) {
  if (!tree) return { tree: null, accepted: 0, ignored: 0, missing: 0, expected: 0, changed: 0 };
  const next = JSON.parse(JSON.stringify(tree));
  const nodes = canonicalNodes(next);
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const byName = new Map(nodes.map((node) => [normalizeName(node.name), node]));
  const baselineOrder = nodes.map((node) => node.id);
  const baselineIndex = new Map(baselineOrder.map((id, index) => [id, index]));
  const baselineParent = new Map(nodes.map((node) => [node.id, node.parentId]));
  const assignmentMap = new Map();
  for (const item of Array.isArray(assignments) ? assignments : []) {
    if (!item || typeof item !== 'object') continue;
    const key = normalizeName(item.name);
    if (key !== '') assignmentMap.set(key, item);
  }

  const mentionEdges = [];
  const seenEdges = new Set();
  for (const edge of Array.isArray(next.edges) ? next.edges : []) {
    if (!edge || !byId.has(edge.from) || !byId.has(edge.to)) continue;
    const key = edge.from + '>' + edge.to;
    if (seenEdges.has(key)) continue;
    seenEdges.add(key);
    mentionEdges.push({ from: edge.from, to: edge.to, why: edge.why || '' });
  }
  const candidateParent = new Map();
  let accepted = 0;
  let ignored = 0;
  let missing = 0;
  const expected = Math.max(0, nodes.length - 1);
  for (const node of nodes) {
    if (node.id === 'root') continue;
    let candidate = baselineParent.get(node.id);
    const assignment = assignmentMap.get(normalizeName(node.name));
    if (!assignment) missing += 1;
    if (assignment) {
      const parent = byName.get(normalizeName(assignment.parent));
      if (parent && parent.id !== node.id) {
        candidate = parent.id;
        accepted += 1;
      } else {
        ignored += 1;
      }
    }
    candidateParent.set(node.id, candidate);
  }

  const attached = new Set([next.id]);
  const remaining = new Set(nodes.filter((node) => node.id !== next.id).map((node) => node.id));
  const finalParent = new Map();
  while (remaining.size > 0) {
    let progressed = false;
    for (const id of baselineOrder) {
      if (!remaining.has(id)) continue;
      const parentId = candidateParent.get(id);
      if (parentId && attached.has(parentId)) {
        finalParent.set(id, parentId);
        attached.add(id);
        remaining.delete(id);
        progressed = true;
      }
    }
    if (progressed) continue;
    const fallback = baselineOrder.find((id) => remaining.has(id) && attached.has(baselineParent.get(id)));
    if (!fallback) break;
    finalParent.set(fallback, baselineParent.get(fallback));
    attached.add(fallback);
    remaining.delete(fallback);
  }

  for (const node of nodes) {
    node.children = [];
    node.references = [];
    node.incoming = [];
    node.edges = [];
    node.childCount = 0;
    node.referenceCount = 0;
    node.parentId = node.id === next.id ? null : (finalParent.get(node.id) || baselineParent.get(node.id));
  }
  for (const node of nodes) {
    if (node.id === next.id) continue;
    const parent = byId.get(node.parentId);
    if (parent) parent.children.push(node);
  }
  const orderOf = (node) => {
    const assignment = assignmentMap.get(normalizeName(node.name));
    return assignment && Number.isFinite(assignment.order) ? assignment.order : baselineIndex.get(node.id);
  };
  for (const node of nodes) {
    node.children.sort((left, right) => (orderOf(left) - orderOf(right)) || (baselineIndex.get(left.id) - baselineIndex.get(right.id)));
  }

  next.depth = 0;
  const queue = [next];
  while (queue.length > 0) {
    const parent = queue.shift();
    for (const child of parent.children) {
      child.depth = parent.depth + 1;
      queue.push(child);
    }
  }

  for (const [to, from] of finalParent) {
    if (!seenEdges.has(from + '>' + to)) mentionEdges.push({ from, to, why: '' });
  }
  const newEdges = [];
  for (const mention of mentionEdges) {
    const kind = finalParent.get(mention.to) === mention.from ? 'primary' : 'shared';
    newEdges.push({ from: mention.from, to: mention.to, kind, why: mention.why });
    const target = byId.get(mention.to);
    const source = byId.get(mention.from);
    if (target && source) {
      target.incoming.push({ from: source.id, fromName: source.name, kind, why: mention.why });
    }
  }
  next.edges = newEdges;
  populateReferenceLeaves(nodes, newEdges);

  let changed = 0;
  for (const node of nodes) {
    if (node.id === next.id) continue;
    if (finalParent.get(node.id) !== baselineParent.get(node.id)) changed += 1;
  }
  return { tree: next, accepted, ignored, missing, expected, changed };
}
