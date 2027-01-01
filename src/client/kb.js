import { readJson, writeJson } from './util.js';

export const KB_GRAPH_KEY = 'dsh.kb.graph.v1';

export const KB_DELETED_KEY = 'dsh.kb.deleted.v1';

export const KB_EXTRACT_PROMPT = '你是知识图谱整理助手。阅读下面的对话/追问板内容，抽取其中确实被解释或使用的概念。只输出一行严格 JSON（不要 markdown 代码块、不要解释、不要换行）：{"concepts":[{"name":"概念名","aliases":["别名"],"definition":"一句话定义","keyPoints":["要点"],"relations":[{"to":"另一个概念名","type":"related|prerequisite|contrast|partOf|appliedIn|causal","confidence":0.8}]}]}。最多 4 个概念，定义不超过 40 个字；没有可抽取的就输出 {"concepts":[]}。\n\n内容：\n';

export const KB_EXTRACT_RETRY_PROMPT = '只输出一行 JSON，不要任何其他文字：{"concepts":[{"name":"概念名","definition":"一句话定义"}]}。最多 3 个概念。内容：\n';

export const KB_EXTRACT_TINY_PROMPT = '直接输出一行 JSON，不要思考过程、不要解释：{"concepts":[{"name":"概念名","definition":"一句话定义"}]}，最多 2 个概念。内容：\n';

export function emptyKbGraph() {
      return { version: 1, groups: [], concepts: [], edges: [], summaries: [], updatedAt: 0 };
    }

export function normalizeConceptKey(name) {
      return String(name === undefined || name === null ? '' : name).trim().toLowerCase().replace(/\s+/g, ' ');
    }

export const KB_STOP_NAMES = new Set([
      '问题', '回答', '内容', '对话', '追问', '概念', '总结', '分析', '定义', '示例', '注意',
      '结论', '原因', '方法', '过程', '结果', '如下', '以下', '其中', '这里', '所以', '因此',
      '作用', '特点', '区别', '联系', '应用', '原理', '步骤', '概述', '简介', '补充', '说明',
    ]);

export function cleanConceptName(raw) {
      let name = String(raw === undefined || raw === null ? '' : raw).trim();
      name = name.replace(/^[\s"'“”‘’`（(【\[\-]+/, '').replace(/[\s"'“”‘’`）)】\]。，、：:；;]+$/, '');
      name = name.trim();
      if (name.length < 2 || name.length > 40) return '';
      if (!/[\p{L}]/u.test(name)) return '';
      if (KB_STOP_NAMES.has(name)) return '';
      return name;
    }

export function readKbDeleted() {
      const stored = readJson(KB_DELETED_KEY, []);
      if (!Array.isArray(stored)) return [];
      return stored.filter((item) => typeof item === 'string' && item.trim() !== '').map((item) => item.trim());
    }

export function addKbDeleted(names) {
      const current = readKbDeleted();
      const seen = new Set(current.map((item) => normalizeConceptKey(item)));
      const next = current.slice();
      for (const name of Array.isArray(names) ? names : []) {
        const key = normalizeConceptKey(name);
        if (key === '' || seen.has(key)) continue;
        seen.add(key);
        next.push(String(name).trim());
      }
      writeJson(KB_DELETED_KEY, next.slice(-500));
    }

export function mergeKbExtraction(graph, extraction, source) {
      const next = graph && graph.version === 1 ? graph : emptyKbGraph();
      next.groups = Array.isArray(next.groups) ? next.groups : [];
      next.concepts = Array.isArray(next.concepts) ? next.concepts : [];
      next.edges = Array.isArray(next.edges) ? next.edges : [];
      const banned = new Set(readKbDeleted().map((item) => normalizeConceptKey(item)));
      const groupId = source && source.groupId ? source.groupId : 'g_unknown';
      if (!next.groups.some((item) => item.id === groupId)) {
        next.groups.push({
          id: groupId,
          kind: source && source.kind ? source.kind : 'session',
          title: source && source.title ? source.title : '',
          sessionId: source && source.sessionId ? source.sessionId : null,
          boardId: source && source.boardId ? source.boardId : null,
          date: source && source.date ? source.date : '',
        });
      }
      const byKey = new Map(next.concepts.map((item) => [normalizeConceptKey(item.name), item]));
      const touched = [];
      const incoming = extraction && Array.isArray(extraction.concepts) ? extraction.concepts : [];
      for (const raw of incoming) {
        if (raw === null || typeof raw !== 'object') continue;
        const name = cleanConceptName(raw.name);
        if (name === '') continue;
        const key = normalizeConceptKey(name);
        const rawAliases = Array.isArray(raw.aliases) ? raw.aliases : [];
        if (banned.has(key) || rawAliases.some((alias) => banned.has(normalizeConceptKey(alias)))) continue;
        let concept = byKey.get(key) || null;
        if (concept === null) {
          for (const item of next.concepts) {
            if (Array.isArray(item.aliases) && item.aliases.some((alias) => normalizeConceptKey(alias) === key)) {
              concept = item;
              break;
            }
          }
        }
        if (concept === null) {
          concept = {
            id: 'c_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 7),
            name,
            aliases: [],
            definition: '',
            keyPoints: [],
            groupIds: [],
            status: 'candidate',
            confidence: 0.6,
            sourceRefs: [],
            revision: 1,
            createdAt: Date.now(),
            updatedAt: Date.now(),
          };
          next.concepts.push(concept);
          byKey.set(key, concept);
        }
        if (typeof raw.definition === 'string' && raw.definition.trim() !== '') concept.definition = raw.definition.trim().slice(0, 600);
        if (Array.isArray(raw.keyPoints)) concept.keyPoints = raw.keyPoints.filter((item) => typeof item === 'string' && item.trim() !== '').slice(0, 8);
        if (Array.isArray(raw.aliases)) concept.aliases = raw.aliases.filter((item) => typeof item === 'string' && item.trim() !== '').slice(0, 6);
        if (concept.groupIds.indexOf(groupId) === -1) concept.groupIds.push(groupId);
        const refKey = [source && source.kind, source && source.sessionId, source && source.boardId, source && source.date].join('|');
        if (!concept.sourceRefs.some((ref) => [ref.kind, ref.sessionId, ref.boardId, ref.date].join('|') === refKey)) {
          concept.sourceRefs.push({
            kind: source && source.kind ? source.kind : 'session',
            sessionId: source && source.sessionId ? source.sessionId : null,
            boardId: source && source.boardId ? source.boardId : null,
            entryId: source && source.entryId ? source.entryId : null,
            date: source && source.date ? source.date : '',
          });
        }
        concept.revision = (typeof concept.revision === 'number' ? concept.revision : 1) + 1;
        concept.updatedAt = Date.now();
        touched.push({ concept, raw });
      }
      const RELATION_TYPES = ['related', 'prerequisite', 'contrast', 'partOf', 'appliedIn', 'causal'];
      for (const item of touched) {
        const relations = Array.isArray(item.raw.relations) ? item.raw.relations : [];
        for (const relation of relations) {
          if (relation === null || typeof relation !== 'object') continue;
          const target = byKey.get(normalizeConceptKey(relation.to));
          if (!target || target.id === item.concept.id) continue;
          const type = RELATION_TYPES.indexOf(relation.type) === -1 ? 'related' : relation.type;
          const confidence = typeof relation.confidence === 'number' && Number.isFinite(relation.confidence)
            ? Math.min(1, Math.max(0, relation.confidence))
            : 0.6;
          const existing = next.edges.find((edge) => edge.from === item.concept.id && edge.to === target.id && edge.type === type);
          if (existing) {
            existing.confidence = Math.max(typeof existing.confidence === 'number' ? existing.confidence : 0, confidence);
          } else {
            next.edges.push({
              id: 'e_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 7),
              from: item.concept.id,
              to: target.id,
              type,
              confidence,
              evidence: [{ sessionId: source && source.sessionId ? source.sessionId : null, date: source && source.date ? source.date : '' }],
            });
          }
        }
      }
      next.updatedAt = Date.now();
      if (next.concepts.length > 2000) next.concepts = next.concepts.slice(-2000);
      if (next.edges.length > 5000) next.edges = next.edges.slice(-5000);
      return next;
    }

export function deleteKbConcept(graph, conceptId) {
      const next = graph && graph.version === 1 ? graph : emptyKbGraph();
      if (typeof conceptId !== 'string' || conceptId === '') return next;
      next.concepts = (Array.isArray(next.concepts) ? next.concepts : []).filter((concept) => concept.id !== conceptId);
      next.edges = (Array.isArray(next.edges) ? next.edges : []).filter((edge) => edge.from !== conceptId && edge.to !== conceptId);
      if (Array.isArray(next.summaries)) {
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
      }
      next.updatedAt = Date.now();
      return next;
    }

export function attachKbQuestionSources(graph, questions) {
      const next = graph && graph.version === 1 ? graph : emptyKbGraph();
      next.groups = Array.isArray(next.groups) ? next.groups : [];
      next.concepts = Array.isArray(next.concepts) ? next.concepts : [];
      const list = Array.isArray(questions) ? questions : [];
      const byGroup = new Map();
      for (const question of list) {
        if (question === null || typeof question !== 'object' || typeof question.groupId !== 'string') continue;
        if (!byGroup.has(question.groupId)) byGroup.set(question.groupId, question);
      }
      for (const question of byGroup.values()) {
        if (!next.groups.some((group) => group.id === question.groupId)) {
          next.groups.push({
            id: question.groupId,
            kind: 'board',
            title: question.groupTitle || '追问板',
            sessionId: question.sessionId || null,
            boardId: question.boardId || null,
            date: question.date || '',
          });
        }
      }
      for (const concept of next.concepts) {
        const names = [concept.name].concat(Array.isArray(concept.aliases) ? concept.aliases : [])
          .map((item) => normalizeConceptKey(item))
          .filter((item) => item !== '');
        if (names.length === 0) continue;
        if (!Array.isArray(concept.sourceRefs)) concept.sourceRefs = [];
        if (!Array.isArray(concept.groupIds)) concept.groupIds = [];
        for (const question of list) {
          const text = String(question.text === undefined || question.text === null ? '' : question.text).toLowerCase();
          if (text === '' || !names.some((name) => text.indexOf(name) !== -1)) continue;
          if (concept.groupIds.indexOf(question.groupId) === -1) concept.groupIds.push(question.groupId);
          const refKey = ['board', question.sessionId, question.boardId, question.entryId, question.date].join('|');
          const exists = concept.sourceRefs.some((ref) => ['board', ref.sessionId, ref.boardId, ref.entryId, ref.date].join('|') === refKey);
          if (!exists) {
            concept.sourceRefs.push({
              kind: 'board',
              sessionId: question.sessionId || null,
              boardId: question.boardId || null,
              entryId: question.entryId || null,
              question: String(question.text || '').slice(0, 120),
              date: question.date || '',
            });
          }
        }
      }
      next.updatedAt = Date.now();
      return next;
    }

export function parseKbExtraction(text) {
      const raw = String(text === undefined || text === null ? '' : text).trim();
      if (raw === '') return null;
      const fenced = raw.replace(/^```(?:json)?\s*/i, '').replace(/```$/i, '').trim();
      const start = fenced.indexOf('{');
      const end = fenced.lastIndexOf('}');
      if (start !== -1 && end > start) {
        let parsed;
        try {
          parsed = JSON.parse(fenced.slice(start, end + 1));
        } catch (error) {
          parsed = null;
        }
        if (parsed !== null && typeof parsed === 'object' && Array.isArray(parsed.concepts)) return parsed;
      }
      // Host output may be cut off mid-JSON (small token cap): salvage the
      // complete name/definition pairs so a summary still lands.
      const salvaged = [];
      const pattern = /"name"\s*:\s*"((?:[^"\\]|\\.){1,80})"[\s\S]{0,400}?"definition"\s*:\s*"((?:[^"\\]|\\.){0,300})"/g;
      let match = pattern.exec(fenced);
      while (match !== null && salvaged.length < 6) {
        let name = match[1];
        let definition = match[2];
        try { name = JSON.parse('"' + name + '"'); } catch (error) { /* keep raw */ }
        try { definition = JSON.parse('"' + definition + '"'); } catch (error) { /* keep raw */ }
        if (name.trim() !== '') salvaged.push({ name: name.trim(), definition: definition.trim() });
        match = pattern.exec(fenced);
      }
      return salvaged.length === 0 ? null : { concepts: salvaged, salvaged: true };
    }

/**
 * Union two client-side graph snapshots for conflict retries.
 *
 * Concepts/edges/groups are keyed by id and `local` wins on duplicates, so a
 * just-saved summary or deletion is not lost when the Host reports a concurrent
 * background extraction. The returned `revision` is the Host revision to use as
 * the next `baseRevision`.
 */
export function mergeKbGraphs(local, remote) {
      const left = local && typeof local === 'object' ? local : {};
      const right = remote && typeof remote === 'object' ? remote : {};
      const unionById = (a, b) => {
        const map = new Map();
        for (const item of Array.isArray(b) ? b : []) if (item && typeof item.id === 'string') map.set(item.id, item);
        for (const item of Array.isArray(a) ? a : []) if (item && typeof item.id === 'string') map.set(item.id, item);
        return [...map.values()];
      };
      const concepts = unionById(left.concepts, right.concepts);
      const ids = new Set(concepts.map((concept) => concept.id));
      const edges = unionById(left.edges, right.edges).filter((edge) => edge && ids.has(edge.from) && ids.has(edge.to));
      const summaryById = new Map();
      for (const summary of Array.isArray(right.summaries) ? right.summaries : []) {
        if (summary && typeof summary.id === 'string') summaryById.set(summary.id, summary);
      }
      for (const summary of Array.isArray(left.summaries) ? left.summaries : []) {
        if (summary && typeof summary.id === 'string') summaryById.set(summary.id, summary);
      }
      const summaryByDay = new Map();
      for (const summary of summaryById.values()) {
        const day = typeof summary.day === 'string' ? summary.day : '';
        const current = summaryByDay.get(day);
        // A re-run produces a new id for the same day. Keep one record per day;
        // the newer/local record wins so a conflict cannot duplicate today's card.
        if (!current || (summary.at || 0) >= (current.at || 0)) summaryByDay.set(day, summary);
      }
      return {
        version: 1,
        revision: typeof right.revision === 'number' ? right.revision : (typeof left.revision === 'number' ? left.revision : 0),
        groups: unionById(left.groups, right.groups),
        concepts,
        edges,
        summaries: [...summaryByDay.values()].sort((a, b) => (b.at || 0) - (a.at || 0)).slice(0, 30),
        updatedAt: Math.max(typeof left.updatedAt === 'number' ? left.updatedAt : 0, typeof right.updatedAt === 'number' ? right.updatedAt : 0, Date.now()),
      };
    }
