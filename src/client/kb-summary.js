/**
 * Summary ("今日脉络") prompt, parser, fingerprints and graph merge helpers.
 *
 * Kept outside kb-page.js so both the UI and Node tests can exercise the exact
 * schema/salvage behavior. The model contract is a single strict JSON object:
 * { summary, threads:[{title, why, concepts}], concepts:[...], relations:[...] }.
 */

import { cleanConceptName, normalizeConceptKey } from './kb.js';

export const KB_SUMMARY_PROMPT = '你是学习脉络汇总助手。阅读下面的“今日追问板问答”和已有知识图谱上下文，把今天的学习整理成可读的脉络。只输出一行严格 JSON（不要 markdown 代码块、不要解释、不要换行）：{"summary":"一段 80-220 字的今日学习脉络总结","threads":[{"title":"主题标题","why":"这些概念为什么连在一起（一句话）","concepts":["概念名"]}],"concepts":[{"name":"概念名","aliases":["别名"],"definition":"一句话定义","keyPoints":["要点"],"relations":[{"to":"另一个概念名","type":"related|prerequisite|contrast|partOf|appliedIn|causal","confidence":0.8}]}],"relations":[{"from":"概念名","to":"概念名","type":"related|prerequisite|contrast|partOf|appliedIn|causal","confidence":0.8}]}。threads 2-6 个，concepts 0-10 个，relations 0-20 条；概念必须是问答或已有图谱里出现过的；今天没有内容就不要编造。\n\n内容：\n';

export const KB_SUMMARY_RETRY_PROMPT = '只输出一行严格 JSON，不要解释、不要 markdown。字段必须齐全：{"summary":"今日学习脉络","threads":[{"title":"主题","why":"为什么","concepts":["概念名"]}],"concepts":[{"name":"概念名","definition":"一句话定义"}],"relations":[{"from":"概念名","to":"概念名","type":"related","confidence":0.7}]}。没有内容就输出 {"summary":"","threads":[],"concepts":[],"relations":[]}。内容：\n';

export const KB_SUMMARY_TINY_PROMPT = '只输出一行 JSON：{"summary":"今日脉络","threads":[{"title":"主题","why":"为什么","concepts":["概念名"]}],"concepts":[],"relations":[]}。不要其他文字。内容：\n';

export const KB_SUMMARY_SCHEMA_ERROR = '模型没有返回完整的 summary/threads/concepts/relations JSON';

function clamp(value, low, high) {
  return Math.max(low, Math.min(high, value));
}

function textOf(value, limit) {
  const text = String(value === undefined || value === null ? '' : value).trim();
  return text.length > limit ? text.slice(0, limit) : text;
}

function stableHash(value) {
  const text = String(value === undefined || value === null ? '' : value);
  let hash = 5381;
  for (let index = 0; index < text.length; index += 1) hash = ((hash << 5) + hash + text.charCodeAt(index)) | 0;
  return (hash >>> 0).toString(36);
}

function parseJsonObject(raw) {
  const trimmed = String(raw === undefined || raw === null ? '' : raw).trim();
  if (trimmed === '') return null;
  const fenced = trimmed.replace(/^```(?:json)?\s*/i, '').replace(/```$/i, '').trim();
  const start = fenced.indexOf('{');
  const end = fenced.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  try {
    const parsed = JSON.parse(fenced.slice(start, end + 1));
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch (error) {
    return null;
  }
}

function normalizeThread(raw) {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'string') {
    const title = textOf(raw, 120);
    return title === '' ? null : { title, why: '', concepts: [] };
  }
  if (typeof raw !== 'object') return null;
  const title = textOf(raw.title !== undefined ? raw.title : (raw.name !== undefined ? raw.name : raw['主题']), 120);
  const why = textOf(raw.why !== undefined ? raw.why : (raw.reason !== undefined ? raw.reason : raw['说明']), 300);
  const source = Array.isArray(raw.concepts) ? raw.concepts
    : (Array.isArray(raw.names) ? raw.names
      : (Array.isArray(raw['概念']) ? raw['概念'] : []));
  const concepts = [];
  const seen = new Set();
  for (const item of source) {
    const name = cleanConceptName(item);
    const key = normalizeConceptKey(name);
    if (name === '' || seen.has(key)) continue;
    seen.add(key);
    concepts.push(name);
    if (concepts.length >= 8) break;
  }
  if (title === '' && concepts.length === 0) return null;
  return { title: title === '' ? concepts[0] : title, why, concepts };
}

function normalizeConcept(raw) {
  if (raw === null || raw === undefined || typeof raw !== 'object') return null;
  const name = cleanConceptName(raw.name);
  if (name === '') return null;
  return {
    ...raw,
    name,
    aliases: Array.isArray(raw.aliases)
      ? raw.aliases.map((alias) => textOf(alias, 40)).filter((alias) => alias !== '').slice(0, 6)
      : [],
    definition: textOf(raw.definition, 600),
    keyPoints: Array.isArray(raw.keyPoints)
      ? raw.keyPoints.map((point) => textOf(point, 200)).filter((point) => point !== '').slice(0, 8)
      : [],
  };
}

function normalizeRelation(raw) {
  if (raw === null || raw === undefined || typeof raw !== 'object') return null;
  const from = textOf(raw.from !== undefined ? raw.from : raw.source, 80);
  const to = textOf(raw.to !== undefined ? raw.to : raw.target, 80);
  if (from === '' || to === '' || normalizeConceptKey(from) === normalizeConceptKey(to)) return null;
  const allowed = ['related', 'prerequisite', 'contrast', 'partOf', 'appliedIn', 'causal'];
  const type = allowed.indexOf(raw.type) === -1 ? 'related' : raw.type;
  const confidence = typeof raw.confidence === 'number' && Number.isFinite(raw.confidence)
    ? clamp(raw.confidence, 0, 1)
    : 0.65;
  return { from, to, type, confidence };
}

export function normalizeKbSummaryObject(raw) {
  if (raw === null || raw === undefined || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const threadsRaw = Array.isArray(raw.threads) ? raw.threads
    : (Array.isArray(raw['脉络']) ? raw['脉络'] : null);
  const hasSummary = typeof raw.summary === 'string';
  const summary = textOf(raw.summary, 4000);
  const threads = Array.isArray(threadsRaw) ? threadsRaw.map(normalizeThread).filter(Boolean).slice(0, 8) : [];
  const concepts = (Array.isArray(raw.concepts) ? raw.concepts : []).map(normalizeConcept).filter(Boolean).slice(0, 12);
  const relations = (Array.isArray(raw.relations) ? raw.relations : []).map(normalizeRelation).filter(Boolean).slice(0, 24);
  const complete = hasSummary && summary !== '' && Array.isArray(threadsRaw)
    && Array.isArray(raw.concepts) && Array.isArray(raw.relations);
  const allEmpty = summary === '' && threads.length === 0 && concepts.length === 0 && relations.length === 0;
  return {
    summary,
    threads,
    concepts,
    relations,
    complete,
    allEmpty,
    legacy: !hasSummary && concepts.length > 0,
  };
}

/**
 * Parse the strict summary object. Returns { value, error, raw, salvaged }.
 * A truncated object can still yield summary/concepts fragments, but `complete`
 * remains false so the caller can surface a visible truncated/schema error.
 */
export function parseKbSummaryResponse(text) {
  const raw = String(text === undefined || text === null ? '' : text);
  const parsed = parseJsonObject(raw);
  if (parsed !== null) {
    const value = normalizeKbSummaryObject(parsed);
    if (value !== null) {
      if (value.allEmpty) return { value, error: 'empty', raw, salvaged: false };
      if (!value.complete) {
        // Old concept-only outputs are still salvageable for review, but they do
        // not satisfy the summary contract and must not be reported as success.
        return { value, error: value.legacy ? 'legacy' : 'schema', raw, salvaged: false };
      }
      return { value, error: '', raw, salvaged: false };
    }
  }
  // Truncated output: recover a complete summary string and complete concept
  // name/definition pairs. Never pretend a partial JSON is a complete summary.
  const fenced = raw.replace(/^```(?:json)?\s*/i, '').replace(/```$/i, '').trim();
  let summary = '';
  const summaryMatch = /"summary"\s*:\s*"((?:[^"\\]|\\.){0,4000})"/.exec(fenced);
  if (summaryMatch !== null) {
    try { summary = JSON.parse('"' + summaryMatch[1] + '"'); } catch (error) { summary = summaryMatch[1]; }
  }
  const concepts = [];
  const pattern = /"name"\s*:\s*"((?:[^"\\]|\\.){1,80})"[\s\S]{0,400}?"definition"\s*:\s*"((?:[^"\\]|\\.){0,300})"/g;
  let match = pattern.exec(fenced);
  while (match !== null && concepts.length < 8) {
    let name = match[1];
    let definition = match[2];
    try { name = JSON.parse('"' + name + '"'); } catch (error) { /* keep raw */ }
    try { definition = JSON.parse('"' + definition + '"'); } catch (error) { /* keep raw */ }
    const clean = normalizeConcept({ name, definition });
    if (clean !== null) concepts.push(clean);
    match = pattern.exec(fenced);
  }
  const value = {
    summary: textOf(summary, 4000),
    threads: [],
    concepts,
    relations: [],
    complete: false,
    allEmpty: summary.trim() === '' && concepts.length === 0,
    legacy: false,
  };
  return { value, error: value.allEmpty ? 'empty' : 'truncated', raw, salvaged: true };
}

export function fingerprintKbQuestions(questions) {
  const list = Array.isArray(questions) ? questions : [];
  const stable = list.map((question) => [
    question && question.sessionId ? question.sessionId : '',
    question && question.boardId ? question.boardId : '',
    question && question.entryId ? question.entryId : '',
    question && question.text ? question.text : '',
    question && question.answer ? question.answer : '',
  ].join('|')).join('\n');
  return stableHash(stable);
}

export function buildKbSummaryContent(questions, graph, options = {}) {
  const list = Array.isArray(questions) ? questions : [];
  const maxChars = options.maxChars === undefined ? 20000 : clamp(Number(options.maxChars) || 20000, 2000, 40000);
  const lines = [];
  let used = 0;
  for (let index = 0; index < list.length; index += 1) {
    const question = list[index];
    const q = textOf(question && question.text, 500);
    if (q === '') continue;
    const a = textOf(question && question.answer, 900);
    const line = '[' + String(index + 1) + ']（' + textOf(question.groupTitle, 80) + '）问：' + q
      + (a === '' ? '' : '\n答：' + a);
    if (used + line.length > maxChars) break;
    lines.push(line);
    used += line.length;
  }
  const concepts = Array.isArray(graph && graph.concepts) ? graph.concepts : [];
  if (concepts.length > 0) {
    const names = concepts.slice(-80).map((concept) => textOf(concept.name, 40)).filter(Boolean);
    lines.push('\n已有图谱概念（仅作消歧，不要重复编造）：' + names.join('、'));
  }
  const edges = Array.isArray(graph && graph.edges) ? graph.edges : [];
  if (edges.length > 0) {
    const byId = new Map(concepts.map((concept) => [concept.id, concept]));
    const relationLines = [];
    for (const edge of edges.slice(-80)) {
      const from = byId.get(edge.from);
      const to = byId.get(edge.to);
      if (!from || !to) continue;
      relationLines.push(textOf(from.name, 30) + '-' + textOf(edge.type, 20) + '->' + textOf(to.name, 30));
    }
    if (relationLines.length > 0) lines.push('已有关系：' + relationLines.join('；'));
  }
  return lines.join('\n');
}

export function buildKbSummaryRecord(value, meta = {}) {
  const at = typeof meta.at === 'number' ? meta.at : Date.now();
  const day = textOf(meta.day, 20) || new Date(at).toISOString().slice(0, 10);
  const questionCount = typeof meta.questionCount === 'number' ? meta.questionCount : 0;
  const model = meta.model && typeof meta.model === 'object'
    ? { provider: textOf(meta.model.provider, 80), name: textOf(meta.model.name, 80) }
    : null;
  return {
    id: 'sum_' + stableHash(day + '|' + (meta.fingerprint || '')),
    day,
    at,
    text: textOf(value && value.summary, 4000),
    threads: Array.isArray(value && value.threads) ? value.threads.map((thread) => ({
      title: textOf(thread.title, 120),
      why: textOf(thread.why, 300),
      concepts: Array.isArray(thread.concepts) ? thread.concepts.slice(0, 8) : [],
      conceptIds: [],
    })) : [],
    questionCount,
    fingerprint: textOf(meta.fingerprint, 80),
    model,
    truncated: meta.truncated === true,
  };
}

/** Map thread names to real concept ids after the extraction has been merged. */
export function attachKbSummaryConceptIds(graph, record) {
  const concepts = graph && Array.isArray(graph.concepts) ? graph.concepts : [];
  const byName = new Map();
  for (const concept of concepts) {
    if (!concept || typeof concept.name !== 'string') continue;
    byName.set(normalizeConceptKey(concept.name), concept.id);
    for (const alias of Array.isArray(concept.aliases) ? concept.aliases : []) {
      byName.set(normalizeConceptKey(alias), concept.id);
    }
  }
  if (!record || typeof record !== 'object') return record;
  record.threads = (Array.isArray(record.threads) ? record.threads : []).map((thread) => {
    const conceptIds = [];
    for (const name of Array.isArray(thread.concepts) ? thread.concepts : []) {
      const id = byName.get(normalizeConceptKey(name));
      if (id && conceptIds.indexOf(id) === -1) conceptIds.push(id);
    }
    return { ...thread, conceptIds };
  });
  return record;
}

export function saveKbSummary(graph, record) {
  const next = graph && typeof graph === 'object' ? graph : {};
  const summaries = Array.isArray(next.summaries) ? next.summaries : [];
  const day = record && record.day ? record.day : '';
  next.summaries = [record].concat(summaries.filter((item) => item && item.day !== day))
    .sort((a, b) => (b.at || 0) - (a.at || 0))
    .slice(0, 30);
  next.updatedAt = Date.now();
  return next;
}

export function latestKbSummary(graph) {
  const summaries = graph && Array.isArray(graph.summaries) ? graph.summaries : [];
  return summaries
    .filter((item) => item && typeof item === 'object')
    .sort((a, b) => (b.at || 0) - (a.at || 0))[0] || null;
}

export function applyKbTopLevelRelations(graph, relations) {
  const next = graph && typeof graph === 'object' ? graph : {};
  next.concepts = Array.isArray(next.concepts) ? next.concepts : [];
  next.edges = Array.isArray(next.edges) ? next.edges : [];
  const byName = new Map();
  for (const concept of next.concepts) {
    byName.set(normalizeConceptKey(concept.name), concept);
    for (const alias of Array.isArray(concept.aliases) ? concept.aliases : []) byName.set(normalizeConceptKey(alias), concept);
  }
  for (const relation of Array.isArray(relations) ? relations : []) {
    const from = byName.get(normalizeConceptKey(relation.from));
    const to = byName.get(normalizeConceptKey(relation.to));
    if (!from || !to || from.id === to.id) continue;
    const existing = next.edges.find((edge) => edge && edge.from === from.id && edge.to === to.id && edge.type === relation.type);
    if (existing) {
      existing.confidence = Math.max(typeof existing.confidence === 'number' ? existing.confidence : 0, relation.confidence);
    } else {
      next.edges.push({
        id: 'e_sum_' + stableHash(from.id + '|' + to.id + '|' + relation.type),
        from: from.id,
        to: to.id,
        type: relation.type,
        confidence: relation.confidence,
        evidence: [{ kind: 'summary', date: new Date().toISOString().slice(0, 10) }],
      });
    }
  }
  next.updatedAt = Date.now();
  return next;
}

export function removeConceptFromSummaries(graph, conceptId) {
  const next = graph && typeof graph === 'object' ? graph : {};
  if (!Array.isArray(next.summaries)) return next;
  next.summaries = next.summaries.map((summary) => {
    if (!summary || typeof summary !== 'object') return summary;
    return {
      ...summary,
      threads: (Array.isArray(summary.threads) ? summary.threads : []).map((thread) => ({
        ...thread,
        conceptIds: (Array.isArray(thread.conceptIds) ? thread.conceptIds : []).filter((id) => id !== conceptId),
      })),
    };
  });
  return next;
}
