import { conceptKey as normalizeName } from './concept-study.js';
/**
 * Pure data helpers for the drill-board concept map.
 *
 * The map must be driven by the real board, not a demo tree:
 *  - the root name follows anchor.term -> first root answer branch -> root question;
 *  - every parsed branch is kept (the old implementation capped at five);
 *  - a concept's explanation is reused when the same question already exists
 *    under the same parent answer, including after a reload.
 *
 * Keep this file free of DOM/React imports so it is unit-testable in Node.
 */
import { conceptMentionsOf, splitConceptBranches } from './concept-branches.js';
import { truncate } from './util.js';
import { extractConceptMarkers, stripHighlightMarkers } from './concept-markup.js';

/* Keep a local plain-text fallback: importing selection-memory here would pull
 * in board-model -> shared.js -> React, which would make this pure model
 * untestable in Node. */
function plainText(value) {
  return stripHighlightMarkers(String(value === undefined || value === null ? '' : value))
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    .replace(/^\s{0,3}>\s?/gm, '')
    .replace(/[#>*_~|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function conceptQuestionText(name) {
  const value = String(name === undefined || name === null ? '' : name).trim();
  return '解释「' + value + '」';
}

function cleanConceptName(name) {
  return String(name === undefined || name === null ? '' : name)
    .trim()
    .replace(/^[\s"'“”‘’「」『』]+/u, '')
    .replace(/[\s"'“”‘’「」『』]+$/u, '')
    .trim();
}

/** Root concepts in the board, in order (root questions with no parent). */
export function rootQuestionsOf(board) {
  if (!board || !Array.isArray(board.entries)) return [];
  return board.entries.filter((entry) => entry.role === 'question' && (entry.parentId === null || entry.parentId === undefined));
}

/** First answer attached to a root question (the seed answer for the first layer). */
export function rootAnswerOf(board) {
  if (!board || !Array.isArray(board.entries)) return null;
  const ids = new Set();
  for (const question of rootQuestionsOf(board)) ids.add(question.id);
  for (const entry of board.entries) {
    if (entry.role === 'answer' && ids.has(entry.parentId)) return entry;
  }
  return null;
}

export function rootConceptNameOf(board) {
  if (!board) return '';
  const anchorTerm = board.anchor && typeof board.anchor.term === 'string' ? board.anchor.term.trim() : '';
  if (anchorTerm !== '') return anchorTerm;
  for (const question of rootQuestionsOf(board)) {
    const answer = Array.isArray(board.entries)
      ? board.entries.find((entry) => entry.role === 'answer' && entry.parentId === question.id)
      : null;
    if (!answer) continue;
    const parsed = splitConceptBranches(answer.text);
    if (parsed.concepts.length > 0) return parsed.concepts[0].name;
  }
  const roots = rootQuestionsOf(board);
  if (roots.length > 0) return truncate(plainText(roots[0].text), 28);
  return '';
}

/**
 * All concept branches of one answer. When the prose contains `{{概念|...}}`
 * markers, those highlighted terms are the only branch source (the explicit
 * section then supplies their "why" text). Legacy answers without markers keep
 * the old explicit-section + bold-mention fallback. Names in `excluded` (root
 * and ancestor concepts) are removed to avoid self-loops.
 */
export function collectConceptBranches(answerText, excluded, maxConcepts, options) {
  const raw = String(answerText === undefined || answerText === null ? '' : answerText);
  if (raw.trim() === '') return [];
  const parsed = splitConceptBranches(raw);
  const markersOnly = options !== null && options !== undefined && options.markersOnly === true;
  const markedNames = extractConceptMarkers(parsed.body);
  let merged;
  if (markedNames.length > 0) {
    const whyByName = new Map(parsed.concepts.map((item) => [normalizeName(item.name), item.why]));
    merged = markedNames.map((name) => ({ name, why: whyByName.get(normalizeName(name)) || '' }));
  } else if (markersOnly || parsed.expanded) {
    merged = [];
  } else {
    merged = parsed.concepts.concat(conceptMentionsOf(parsed.body));
  }
  if (parsed.expanded) merged.push(...parsed.concepts);
  const blocked = new Set((Array.isArray(excluded) ? excluded : []).map(normalizeName));
  const limit = Number.isFinite(maxConcepts) && maxConcepts > 0 ? Math.floor(maxConcepts) : Infinity;
  const seen = new Set();
  const out = [];
  for (const concept of merged) {
    const name = cleanConceptName(concept && concept.name);
    if (name === '') continue;
    const key = normalizeName(name);
    if (blocked.has(key) || seen.has(key)) continue;
    seen.add(key);
    const why = concept && typeof concept.why === 'string' ? concept.why.trim() : '';
    out.push({ name, why });
    if (out.length >= limit) break;
  }
  return out;
}

export function isGeneratedConceptQuestionText(text) {
  return /^解释「[^」]+」$/.test(String(text === undefined || text === null ? '' : text).trim());
}

/**
 * Collect concept branches from one answer and from its ordinary follow-up
 * answers (the non-concept discussion attached under it). Generated concept
 * questions (`解释「...」`) are skipped because they form their own graph nodes.
 * The primary answer may keep the legacy bold/branch fallback when allowed;
 * follow-up answers always use markers only so prose emphasis never becomes a
 * fake concept.
 */
export function collectThreadConceptBranches(board, answerId, excluded, maxConcepts, options) {
  if (!board || !Array.isArray(board.entries) || typeof answerId !== 'string' || answerId === '') return [];
  const { byParent, byId, aliases, explanations } = options?.index || indexConcepts(board);
  const primary = byId.get(answerId);
  if (primary?.role !== 'answer') return [];
  const sources = [primary];
  // Keep the original Q&A intact. Include the branches of confirmed aliases.
  if (aliases.size) {
    const question = byId.get(primary.parentId);
    for (const [alias, target] of aliases) {
      const other = explanations.get(alias)?.answer;
      if (other && question?.text === conceptQuestionText(target)) sources.push(other);
    }
  }
  const queue = sources.map(source => source.id);
  while (queue.length > 0) {
    const parentId = queue.shift();
    for (const question of byParent.get(parentId) || []) {
      if (question.role !== 'question' || isGeneratedConceptQuestionText(question.text)) continue;
      const answers = (byParent.get(question.id) || []).filter((entry) => entry.role === 'answer' && String(entry.text || '').trim() !== '');
      for (const answer of answers) {
        sources.push(answer);
        queue.push(answer.id);
      }
    }
  }
  if (options?.allVersions) {
    for (const source of sources.slice()) sources.push(...(source.versions || []));
  }
  const allowFallback = options === null || options === undefined || options.allowLegacyFallback !== false;
  const seen = new Set();
  const out = [];
  const limit = Number.isFinite(maxConcepts) && maxConcepts > 0 ? Math.floor(maxConcepts) : Infinity;
  for (let index = 0; index < sources.length; index += 1) {
    const branches = collectConceptBranches(sources[index].text, excluded, Infinity, { markersOnly: sources[index].explicitConcepts || index > 0 || !allowFallback });
    for (const branch of branches) {
      const target = aliases.get(normalizeName(branch.name));
      if (target) {
        if (excluded?.some(name => normalizeName(name) === normalizeName(target))) continue;
        branch.name = target;
      }
      const key = normalizeName(branch.name);
      if (key === '' || seen.has(key)) continue;
      seen.add(key);
      out.push(branch);
      if (out.length >= limit) return out;
    }
  }
  return out;
}

export function findAnswerById(board, answerId) {
  if (!board || !Array.isArray(board.entries) || typeof answerId !== 'string') return null;
  const entry = board.entries.find((item) => item.role === 'answer' && item.id === answerId);
  return entry || null;
}

/**
 * Reuse an explanation already written to the board. The generated question is
 * always `解释「name」` (displayQuestion), parented to the answer that listed the
 * concept. This is what makes reopening/returning cost no extra LLM request.
 */
export function findConceptExplanation(board, name, parentAnswerId) {
  return indexConcepts(board, parentAnswerId || null).explanations.get(normalizeName(name)) || null;
}

export function findAnyConceptExplanation(board, name) {
  return indexConcepts(board).explanations.get(normalizeName(name)) || null;
}

// Build once per overview; no long-lived cache of mutable board entries.
export function indexConcepts(board, parentId) {
  const byParent = new Map();
  const byId = new Map();
  const explanations = new Map();
  const aliases = new Map();
  for (const entry of board?.entries || []) {
    byId.set(entry.id, entry);
    if (!byParent.has(entry.parentId)) byParent.set(entry.parentId, []);
    byParent.get(entry.parentId).push(entry);
  }
  for (const question of byId.values()) {
    if (question.role !== 'question') continue;
    if (parentId !== undefined && (question.parentId || null) !== parentId) continue;
    const match = /^解释「([^」]+)」$/.exec(String(question.text || '').trim());
    if (!match) continue;
    for (const answer of byParent.get(question.id) || []) {
      if (answer.role === 'answer' && String(answer.text || '').trim()) {
        explanations.set(normalizeName(match[1]), { question, answer });
      }
    }
  }
  for (const item of board?.conceptOrganization?.assignments || []) {
    if (item.aliasOf && explanations.has(normalizeName(item.aliasOf))) aliases.set(normalizeName(item.name), item.aliasOf);
  }
  return { byParent, byId, explanations, aliases };
}

/** Build a single-column concept state from an answer entry. */
export function conceptsFromAnswer(board, answer, excluded, maxConcepts) {
  if (!answer) return [];
  return collectConceptBranches(answer.text, excluded, maxConcepts).map((concept) => ({
    name: concept.name,
    why: concept.why,
    answerId: null,
    parentAnswerId: answer.id,
    status: 'idle',
  }));
}
