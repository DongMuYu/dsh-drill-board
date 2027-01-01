import { conceptKey as normalizeName } from './concept-study.js';
/**
 * Global concept tree for the overview mode. The drill engine only shows one
 * column at a time; this module collapses every known explanation on the board
 * into a single rooted tree with stable, testable auto-layout.
 *
 * Keep this file free of DOM/React imports so it can be unit-tested in Node.
 */
import { splitConceptBranches } from './concept-branches.js';
import { indexConcepts, collectThreadConceptBranches, findAnswerById, rootAnswerOf, rootConceptNameOf } from './concept-map-model.js';

/**
 * Turn shared mention edges into compact reference leaves under the explaining
 * parent. Both the baseline BFS tree and the manually organized tree share this
 * step so the visual rules stay identical.
 */
export function populateReferenceLeaves(nodes, edges) {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  for (const node of nodes) {
    node.childCount = Array.isArray(node.children) ? node.children.length : 0;
    node.referenceCount = 0;
    node.references = [];
  }
  function isAncestor(targetId, node) {
    let parentId = node.parentId;
    while (parentId !== null && parentId !== undefined) {
      if (parentId === targetId) return true;
      const parent = byId.get(parentId);
      parentId = parent ? parent.parentId : null;
    }
    return false;
  }
  for (const edge of edges) {
    if (edge.kind !== 'shared') continue;
    const from = byId.get(edge.from);
    const to = byId.get(edge.to);
    if (!from || !to) continue;
    if ((from.children || []).some((child) => child.id === to.id)) continue;
    if ((from.references || []).some((reference) => reference.refId === to.id)) continue;
    const loop = isAncestor(to.id, from);
    from.references.push({
      id: 'ref:' + from.id + '>' + to.id,
      name: to.name,
      kind: 'reference',
      refId: to.id,
      loop,
      why: edge.why || '',
      parentId: from.id,
      parentAnswerId: from.answerId || null,
      answerId: null,
      meaning: '',
      hasExplanation: false,
      children: [],
      references: [],
      incoming: [],
      edges: [],
      childCount: 0,
      referenceCount: 0,
      depth: from.depth + 1,
    });
    to.referenceCount += 1;
  }
}

/**
 * Build the explored concept tree of one board. Only concepts that have an
 * answered explanation are included; unopened branches stay in the drill view
 * and never clutter the overview. Concepts are deduped globally by normalized
 * name (the first included occurrence keeps its parent); an explanation is
 * reused wherever it was generated, which makes the overview stable after a
 * reload. `meaning` is the answer body before the concept-branch section.
 */
export function buildConceptTree(board, rootName, maxConcepts, rootAnswerId, rootKind) {
  if (!board) return null;
  const name = String(rootName || '').trim() || rootConceptNameOf(board);
  if (name === '') return null;
  const rootAnswer = (typeof rootAnswerId === 'string' && rootAnswerId !== '' ? findAnswerById(board, rootAnswerId) : null) || rootAnswerOf(board);
  const rootParsed = rootAnswer ? splitConceptBranches(rootAnswer.text) : { body: '', concepts: [] };
  const rootKey = normalizeName(name);
  const kind = rootKind === 'question' ? 'question' : 'concept';
  const root = {
    id: 'root',
    name,
    kind,
    why: '',
    parentId: null,
    parentAnswerId: null,
    answerId: rootAnswer ? rootAnswer.id : null,
    meaning: rootParsed.body,
    hasExplanation: rootAnswer !== null,
    children: [],
    references: [],
    incoming: [],
    edges: [],
    childCount: 0,
    referenceCount: 0,
    depth: 0,
  };
  const index = indexConcepts(board);
  const byKey = new Map([[rootKey, root]]);
  const edges = [];
  const queue = [root];

  while (queue.length > 0) {
    const parent = queue.shift();
    if (!parent.answerId) continue;
    const excluded = parent.id === 'root' ? [name] : [name, parent.name];
    const branches = collectThreadConceptBranches(board, parent.answerId, excluded, maxConcepts, {
      index, allVersions: true,
      allowLegacyFallback: parent.id === 'root' ? kind !== 'question' : true,
    });
    for (const branch of branches) {
      const key = normalizeName(branch.name);
      if (key === '') continue;
      const existing = byKey.get(key);
      if (existing) {
        if (existing.id === parent.id || (existing.id === 'root' && parent.id === 'root')) continue;
        if (edges.some((edge) => edge.from === parent.id && edge.to === existing.id)) continue;
        edges.push({ from: parent.id, to: existing.id, kind: 'shared', why: branch.why || '' });
        continue;
      }
      const explanation = index.explanations.get(key);
      const answer = explanation ? explanation.answer : null;
      if (answer === null) continue;
      const parsed = splitConceptBranches(answer.text);
      const child = {
        id: 'concept:' + key,
        name: branch.name,
        kind: 'concept',
        why: branch.why || '',
        parentId: parent.id,
        parentAnswerId: parent.answerId,
        answerId: answer.id,
        meaning: parsed.body,
        hasExplanation: true,
        children: [],
        references: [],
        incoming: [],
        edges: [],
        childCount: 0,
        referenceCount: 0,
        depth: parent.depth + 1,
      };
      parent.children.push(child);
      byKey.set(key, child);
      edges.push({ from: parent.id, to: child.id, kind: 'primary', why: branch.why || '' });
      queue.push(child);
    }
  }

  const byId = new Map(Array.from(byKey.values()).map((node) => [node.id, node]));
  for (const edge of edges) {
    const from = byId.get(edge.from);
    const to = byId.get(edge.to);
    if (!from || !to) continue;
    to.incoming.push({ from: from.id, fromName: from.name, kind: edge.kind, why: edge.why || '' });
  }
  populateReferenceLeaves(Array.from(byKey.values()), edges);
  root.edges = edges;
  return root;
}

/**
 * Tidy left-to-right tree layout. Primary children and reference leaves share
 * the next column; reference leaves are smaller and never expand. The
 * viewport applies pan/zoom-to-fit.
 */
export function layoutConceptTree(root, options = {}) {
  const nodeWidth = Number.isFinite(options.nodeWidth) ? options.nodeWidth : 196;
  const nodeHeight = Number.isFinite(options.nodeHeight) ? options.nodeHeight : 56;
  const columnGap = Number.isFinite(options.columnGap) ? options.columnGap : 68;
  const rowGap = Number.isFinite(options.rowGap) ? options.rowGap : 16;
  const referenceRowGap = Number.isFinite(options.referenceRowGap) ? options.referenceRowGap : 8;
  const padding = Number.isFinite(options.padding) ? options.padding : 28;
  const referenceWidth = Number.isFinite(options.referenceWidth) ? options.referenceWidth : Math.round(nodeWidth * 0.82);
  const referenceHeight = Number.isFinite(options.referenceHeight) ? options.referenceHeight : Math.max(34, Math.round(nodeHeight * 0.64));
  const includeReferences = options.includeReferences !== false;
  if (!root) return { nodes: [], edges: [], width: 0, height: 0, nodeWidth, nodeHeight, referenceWidth, referenceHeight };

  function childrenOf(node) {
    const primary = Array.isArray(node.children) ? node.children : [];
    const references = includeReferences && Array.isArray(node.references) ? node.references : [];
    return primary.concat(references);
  }
  function widthOf(node) {
    return node.kind === 'reference' ? referenceWidth : nodeWidth;
  }
  function heightOf(node) {
    return node.kind === 'reference' ? referenceHeight : nodeHeight;
  }
  function gapAfter(child) {
    return child.kind === 'reference' ? referenceRowGap : rowGap;
  }

  const heights = new Map();
  function measure(node) {
    if (heights.has(node)) return heights.get(node);
    const children = childrenOf(node);
    if (children.length === 0) {
      const value = heightOf(node);
      heights.set(node, value);
      return value;
    }
    let total = 0;
    for (let index = 0; index < children.length; index += 1) {
      total += measure(children[index]);
      if (index < children.length - 1) total += gapAfter(children[index]);
    }
    const value = Math.max(heightOf(node), total);
    heights.set(node, value);
    return value;
  }
  const rootHeight = measure(root);
  const nodes = [];
  const edges = [];
  let maxDepth = 0;

  function place(node, depth, top) {
    maxDepth = Math.max(maxDepth, depth);
    const x = padding + depth * (nodeWidth + columnGap);
    const subHeight = measure(node);
    const height = heightOf(node);
    const y = top + (subHeight - height) / 2;
    nodes.push({
      id: node.id,
      name: node.name,
      kind: node.kind || 'concept',
      refId: node.refId || null,
      loop: node.loop === true,
      why: node.why,
      parentId: node.parentId,
      parentAnswerId: node.parentAnswerId,
      answerId: node.answerId,
      meaning: node.meaning,
      hasExplanation: node.hasExplanation,
      incoming: Array.isArray(node.incoming) ? node.incoming : [],
      depth,
      x,
      y,
      width: widthOf(node),
      height,
      childCount: Array.isArray(node.children) ? node.children.length : (Number.isFinite(node.childCount) ? node.childCount : 0),
      referenceCount: Number.isFinite(node.referenceCount) ? node.referenceCount : 0,
    });
    const children = childrenOf(node);
    let childrenHeight = 0;
    for (let index = 0; index < children.length; index += 1) {
      childrenHeight += measure(children[index]);
      if (index < children.length - 1) childrenHeight += gapAfter(children[index]);
    }
    let childTop = top + (subHeight - childrenHeight) / 2;
    for (const child of children) {
      place(child, depth + 1, childTop);
      const reference = child.kind === 'reference';
      edges.push({
        from: node.id,
        to: child.id,
        kind: reference ? 'reference' : 'primary',
        loop: reference && child.loop === true,
        refId: reference ? child.refId || null : null,
        why: child.why || '',
      });
      childTop += measure(child) + gapAfter(child);
    }
  }
  place(root, 0, padding);
  return {
    nodes,
    edges,
    width: padding * 2 + (maxDepth + 1) * nodeWidth + maxDepth * columnGap,
    height: padding * 2 + rootHeight,
    nodeWidth,
    nodeHeight,
    referenceWidth,
    referenceHeight,
  };
}

export function findConceptNode(root, id) {
  if (!root || !id) return null;
  if (root.id === id) return root;
  for (const child of root.children || []) {
    const found = findConceptNode(child, id);
    if (found !== null) return found;
  }
  return null;
}

/**
 * Root-to-node chain of canonical tree nodes for one node id, or null when
 * the id is not part of the primary hierarchy. Reference leaves are resolved
 * to their canonical node by the caller before asking for the chain.
 */
export function findConceptPath(root, id) {
  if (!root || !id) return null;
  if (root.id === id) return [root];
  for (const child of root.children || []) {
    const below = findConceptPath(child, id);
    if (below !== null) return [root, ...below];
  }
  return null;
}

export function findConceptNodeByName(root, name) {
  const key = normalizeName(name);
  if (!root || key === '') return null;
  if (normalizeName(root.name) === key) return root;
  for (const child of root.children || []) {
    const found = findConceptNodeByName(child, name);
    if (found !== null) return found;
  }
  return null;
}
