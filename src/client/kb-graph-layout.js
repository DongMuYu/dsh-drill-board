/**
 * Pure, deterministic KB relationship-graph helpers.
 *
 * The page must stay dependency-free, so this module owns both the view model
 * (group/search/120-node limiter) and a small force/radial layout. Given the
 * same graph and viewport it returns exactly the same coordinates: no
 * `Math.random`, no time seed and no external graph library.
 */

export const KB_RELATION_TYPES = ['related', 'prerequisite', 'contrast', 'partOf', 'appliedIn', 'causal'];
export const KB_GRAPH_LIMIT = 120;

const GROUP_TONES = 6;

function clamp(value, low, high) {
  return Math.max(low, Math.min(high, value));
}

function normalizeText(value) {
  return String(value === undefined || value === null ? '' : value).trim().toLowerCase();
}

export function kbRelationType(value) {
  return KB_RELATION_TYPES.indexOf(value) === -1 ? 'related' : value;
}

export function kbStableHash(value) {
  const text = String(value === undefined || value === null ? '' : value);
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function unitFromHash(value, salt) {
  return (kbStableHash(String(value) + '\u0000' + String(salt)) % 100000) / 100000;
}

export function kbNodeWidth(name) {
  const text = String(name === undefined || name === null ? '' : name);
  const units = Array.from(text).reduce((sum, char) => sum + (/[\u2e80-\uffff]/.test(char) ? 1.55 : 0.92), 0);
  return clamp(78 + units * 7.2, 100, 188);
}

export function kbConceptStatus(concept) {
  const status = concept && typeof concept.status === 'string' ? concept.status : '';
  return status === 'confirmed' || status === 'rejected' || status === 'candidate' ? status : 'candidate';
}

export function kbGroupTone(groupId) {
  return kbStableHash(groupId || '__ungrouped') % GROUP_TONES;
}

export function buildKbGraphView(graph, options = {}) {
  const source = graph && typeof graph === 'object' ? graph : {};
  const groups = (Array.isArray(source.groups) ? source.groups : [])
    .filter((group) => group && typeof group.id === 'string' && group.id !== '')
    .map((group) => ({
      id: group.id,
      title: typeof group.title === 'string' && group.title.trim() !== '' ? group.title.trim() : group.id,
      kind: typeof group.kind === 'string' ? group.kind : '',
      date: typeof group.date === 'string' ? group.date : '',
    }));
  const groupTitle = new Map(groups.map((group) => [group.id, group.title]));
  const concepts = (Array.isArray(source.concepts) ? source.concepts : [])
    .filter((concept) => concept && typeof concept.id === 'string' && concept.id !== '' && typeof concept.name === 'string')
    .map((concept) => {
      const groupIds = Array.isArray(concept.groupIds) ? concept.groupIds.filter((id) => typeof id === 'string' && id !== '') : [];
      const firstGroup = groupIds[0] || '__ungrouped';
      return {
        ...concept,
        groupIds,
        groupId: firstGroup,
        groupTitle: groupTitle.get(firstGroup) || '',
        tone: kbGroupTone(firstGroup),
        statusKind: kbConceptStatus(concept),
        aliases: Array.isArray(concept.aliases) ? concept.aliases.filter((item) => typeof item === 'string') : [],
      };
    });
  const activeGroupId = typeof options.activeGroupId === 'string' ? options.activeGroupId : '';
  const scoped = activeGroupId === ''
    ? concepts
    : concepts.filter((concept) => concept.groupIds.indexOf(activeGroupId) !== -1);
  const query = normalizeText(options.query);
  const limit = options.limit === undefined ? KB_GRAPH_LIMIT : clamp(Number(options.limit) || KB_GRAPH_LIMIT, 1, KB_GRAPH_LIMIT);
  const matchedIds = new Set();
  if (query !== '') {
    for (const concept of scoped) {
      const haystack = [
        concept.name,
        concept.definition,
        ...(concept.aliases || []),
        concept.groupTitle,
      ].map(normalizeText).join(' ');
      if (haystack.indexOf(query) !== -1) matchedIds.add(concept.id);
    }
  }
  const visible = scoped.slice(0, limit);
  const visibleIds = new Set(visible.map((concept) => concept.id));
  const edges = (Array.isArray(source.edges) ? source.edges : [])
    .filter((edge) => edge && typeof edge.from === 'string' && typeof edge.to === 'string'
      && visibleIds.has(edge.from) && visibleIds.has(edge.to) && edge.from !== edge.to)
    .map((edge) => ({
      ...edge,
      type: kbRelationType(edge.type),
      confidence: typeof edge.confidence === 'number' && Number.isFinite(edge.confidence)
        ? clamp(edge.confidence, 0, 1)
        : 0.6,
    }));
  const degree = new Map(visible.map((concept) => [concept.id, 0]));
  for (const edge of edges) {
    degree.set(edge.from, (degree.get(edge.from) || 0) + 1);
    degree.set(edge.to, (degree.get(edge.to) || 0) + 1);
  }
  const nodes = visible.map((concept) => ({
    ...concept,
    degree: degree.get(concept.id) || 0,
    width: kbNodeWidth(concept.name),
    height: 34,
  }));
  return {
    concepts,
    groups,
    nodes,
    edges,
    query,
    activeGroupId,
    matchedIds,
    hasSearch: query !== '',
    hasMatch: query === '' || matchedIds.size > 0,
    totalCount: concepts.length,
    scopedCount: scoped.length,
    hiddenCount: Math.max(0, scoped.length - visible.length),
    visibleCount: visible.length,
  };
}

function groupCenters(nodes, width, height) {
  const keys = [];
  const byKey = new Map();
  for (const node of nodes) {
    const key = node.groupId || '__ungrouped';
    if (!byKey.has(key)) {
      byKey.set(key, []);
      keys.push(key);
    }
    byKey.get(key).push(node);
  }
  const centers = new Map();
  const cx = width / 2;
  const cy = height / 2;
  const ring = keys.length <= 1 ? 0 : Math.min(width, height) * 0.27;
  for (let index = 0; index < keys.length; index += 1) {
    const angle = -Math.PI / 2 + (Math.PI * 2 * index) / Math.max(1, keys.length);
    centers.set(keys[index], {
      x: cx + Math.cos(angle) * ring,
      y: cy + Math.sin(angle) * ring * 0.72,
    });
  }
  return { keys, byKey, centers };
}

function ellipsePad(node, ux, uy, extra) {
  const rx = Math.max(1, node.width / 2);
  const ry = Math.max(1, node.height / 2);
  const ax = Math.abs(ux) < 0.0001 ? 0.0001 : Math.abs(ux);
  const ay = Math.abs(uy) < 0.0001 ? 0.0001 : Math.abs(uy);
  return Math.min(rx / ax, ry / ay) + extra;
}

function buildEdgeGeometry(nodes, edge) {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const from = byId.get(edge.from);
  const to = byId.get(edge.to);
  if (!from || !to) return null;
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const distance = Math.max(1, Math.hypot(dx, dy));
  const ux = dx / distance;
  const uy = dy / distance;
  const sourcePad = ellipsePad(from, ux, uy, 7);
  const targetPad = ellipsePad(to, ux, uy, 11);
  const x1 = from.x + ux * sourcePad;
  const y1 = from.y + uy * sourcePad;
  const x2 = to.x - ux * targetPad;
  const y2 = to.y - uy * targetPad;
  const side = kbStableHash(edge.id || edge.from + '|' + edge.to) % 2 === 0 ? 1 : -1;
  const bend = side * Math.min(38, distance * 0.11);
  const cx = (x1 + x2) / 2 - uy * bend;
  const cy = (y1 + y2) / 2 + ux * bend;
  return {
    x1,
    y1,
    x2,
    y2,
    cx,
    cy,
    d: 'M' + x1.toFixed(2) + ' ' + y1.toFixed(2)
      + ' Q' + cx.toFixed(2) + ' ' + cy.toFixed(2)
      + ' ' + x2.toFixed(2) + ' ' + y2.toFixed(2),
  };
}

/**
 * Deterministic group-seeded force layout. The force phase is bounded by
 * KB_GRAPH_LIMIT, so even the largest permitted graph is a small O(n²) pass.
 */
export function layoutKbGraph(view, width, height) {
  const nodes = (view && Array.isArray(view.nodes) ? view.nodes : []).map((node) => ({ ...node }));
  const edges = view && Array.isArray(view.edges) ? view.edges : [];
  const w = Math.max(320, Number(width) || 900);
  const h = Math.max(280, Number(height) || 540);
  if (nodes.length === 0) return { nodes: [], edges: [], width: w, height: h, groupCenters: [] };
  const groups = groupCenters(nodes, w, h);
  const indexById = new Map(nodes.map((node, index) => [node.id, index]));
  const positions = nodes.map((node, index) => {
    const center = groups.centers.get(node.groupId || '__ungrouped') || { x: w / 2, y: h / 2 };
    const siblings = groups.byKey.get(node.groupId || '__ungrouped') || [node];
    const siblingIndex = siblings.indexOf(node);
    const count = Math.max(1, siblings.length);
    const angle = unitFromHash(node.id, 'angle') * Math.PI * 2 + siblingIndex * 2.399963;
    const spread = 20 + Math.sqrt((siblingIndex + 1) / count) * Math.min(170, 30 * Math.sqrt(count) + 48);
    return {
      x: center.x + Math.cos(angle) * spread + (unitFromHash(node.id, 'x') - 0.5) * 10,
      y: center.y + Math.sin(angle) * spread * 0.7 + (unitFromHash(node.id, 'y') - 0.5) * 10,
      vx: 0,
      vy: 0,
    };
  });
  const edgeIndexes = edges.map((edge) => ({
    a: indexById.get(edge.from),
    b: indexById.get(edge.to),
  })).filter((item) => item.a !== undefined && item.b !== undefined);
  const centerX = w / 2;
  const centerY = h / 2;
  const marginX = 72;
  const marginY = 58;
  const iterations = clamp(84 + Math.round(nodes.length / 2), 84, 132);
  const repulsion = Math.pow(Math.min(w, h) / Math.max(1, Math.sqrt(nodes.length)), 2) * 0.72;
  for (let step = 0; step < iterations; step += 1) {
    const damping = 0.84 - step / (iterations * 9);
    for (let i = 0; i < positions.length; i += 1) {
      const a = positions[i];
      const nodeA = nodes[i];
      for (let j = i + 1; j < positions.length; j += 1) {
        const b = positions[j];
        const nodeB = nodes[j];
        let dx = a.x - b.x;
        let dy = a.y - b.y;
        let dist2 = dx * dx + dy * dy;
        if (dist2 < 0.01) {
          dx = (unitFromHash(nodeA.id + nodeB.id, 'dx') - 0.5) || 0.5;
          dy = (unitFromHash(nodeA.id + nodeB.id, 'dy') - 0.5) || -0.5;
          dist2 = 1;
        }
        const dist = Math.sqrt(dist2);
        const minDist = (nodeA.width + nodeB.width) * 0.5 + 46;
        const force = (repulsion / dist2) * 0.9 + (dist < minDist ? (minDist - dist) * 0.045 : 0);
        const ux = dx / dist;
        const uy = dy / dist;
        a.vx += ux * force;
        a.vy += uy * force;
        b.vx -= ux * force;
        b.vy -= uy * force;
      }
    }
    for (const item of edgeIndexes) {
      const a = positions[item.a];
      const b = positions[item.b];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const dist = Math.max(1, Math.hypot(dx, dy));
      const force = (dist - 128) * 0.0045;
      const ux = dx / dist;
      const uy = dy / dist;
      a.vx += ux * force;
      a.vy += uy * force;
      b.vx -= ux * force;
      b.vy -= uy * force;
    }
    for (let index = 0; index < positions.length; index += 1) {
      const node = nodes[index];
      const position = positions[index];
      const groupCenter = groups.centers.get(node.groupId || '__ungrouped') || { x: centerX, y: centerY };
      position.vx += (groupCenter.x - position.x) * 0.0018;
      position.vy += (groupCenter.y - position.y) * 0.0018;
      position.vx += (centerX - position.x) * 0.00035;
      position.vy += (centerY - position.y) * 0.00035;
      position.vx *= damping;
      position.vy *= damping;
      position.x = clamp(position.x + position.vx, marginX, w - marginX);
      position.y = clamp(position.y + position.vy, marginY, h - marginY);
    }
  }
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const position of positions) {
    minX = Math.min(minX, position.x);
    maxX = Math.max(maxX, position.x);
    minY = Math.min(minY, position.y);
    maxY = Math.max(maxY, position.y);
  }
  const halfW = Math.max(...nodes.map((node) => node.width / 2), 60);
  const halfH = 17;
  const padX = halfW + 18;
  const padY = halfH + 18;
  const contentW = Math.max(1, maxX - minX);
  const contentH = Math.max(1, maxY - minY);
  const availableW = Math.max(1, w - padX * 2);
  const availableH = Math.max(1, h - padY * 2);
  const scale = Math.min(1, availableW / contentW, availableH / contentH);
  const offsetX = padX + (availableW - contentW * scale) / 2 - minX * scale;
  const offsetY = padY + (availableH - contentH * scale) / 2 - minY * scale;
  const laidOut = nodes.map((node, index) => {
    const position = positions[index];
    return {
      ...node,
      x: +(position.x * scale + offsetX).toFixed(2),
      y: +(position.y * scale + offsetY).toFixed(2),
    };
  });
  const byId = new Map(laidOut.map((node) => [node.id, node]));
  const laidOutEdges = [];
  for (const edge of edges) {
    const geometry = buildEdgeGeometry(laidOut, edge);
    if (!geometry) continue;
    laidOutEdges.push({ ...edge, ...geometry, fromNode: byId.get(edge.from), toNode: byId.get(edge.to) });
  }
  const groupCentersList = groups.keys.map((key) => {
    const members = laidOut.filter((node) => (node.groupId || '__ungrouped') === key);
    return {
      id: key,
      title: members[0] ? members[0].groupTitle : '',
      tone: kbGroupTone(key),
      x: members.length === 0 ? centerX : members.reduce((sum, node) => sum + node.x, 0) / members.length,
      y: members.length === 0 ? centerY : Math.min(...members.map((node) => node.y)) - 34,
    };
  });
  return { nodes: laidOut, edges: laidOutEdges, width: w, height: h, groupCenters: groupCentersList };
}
