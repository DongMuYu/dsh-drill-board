/**
 * Concept-map text, generation templates and adjustable defaults.
 *
 * Keep this file free of DOM/React imports so prompt, font and count behavior
 * can be unit-tested directly in Node.
 */

export const CONCEPT_FONT_MIN = 14;
export const CONCEPT_FONT_MAX = 24;
export const CONCEPT_FONT_DEFAULT = 18;
export const CONCEPT_MIN_COUNT_DEFAULT = 0;
export const CONCEPT_MAX_COUNT_DEFAULT = 6;
export const CONCEPT_COUNT_MIN_LIMIT = 0;
export const CONCEPT_COUNT_MAX_LIMIT = 12;

export const FOLLOWUP_ANSWER_REQUEST = '（回答要求：优先遵从我在问题里提出的提示词与要求；结合我提供的上下文回答，保持与上文讨论的连贯性；根据问题复杂度决定篇幅——简单结论用 1-2 句，需要解释原因/机制/步骤/区别/条件时给 3-6 句或少量条目。结论先给出，再补充理由或条件；不要以「一句话直觉」「一句话总结」「一句话定义」「简单来说」这类元标签开头，第一句就直接说概念/结论本身。不复述问题、不寒暄、不写无关内容。遇到英文缩写或专业术语，第一次出现时用括号补出中文全称、英文全称和缩写由来/字面义；如果只是约定俗成的名字而不是首字母缩写，要明确说明。解释中如果出现新的关键概念，不要当场无限展开；哪些概念值得继续追问由后面的正文标记规则决定，不要另列概念清单。举例时请用最小的具体数值算例、按常规通用方法一步步算，不要用奇异特殊情况或特判。数学公式用 $...$ 或 $$...$$ 表示。）';

export const EXAMPLE_ANSWER_REQUEST = '（回答要求：我要的是具体算例。请用最小、最简单的具体数值或符号例子（例如 n=3、2×2、两步计算），按常规通用方法一步一步算给我看；不要为了省事使用奇异特殊情况、特殊构造、特判或非常规技巧，也不要跳到结果；每一步都写清楚。算完用一句话点明这个例子说明的一般结论。关键词按后面的正文标记规则高亮；数学公式用 $...$ 表示。）';
export const MAX_CONCEPT_PROMPT_CHARS = 8000;
export const MAX_CONCEPT_METHOD_CHARS = 4000;

export const DEFAULT_CONCEPT_METHOD = '先给出定义或本质，再用短句说明作用、条件或一个最小例子。用 {{1|核心结论}}、{{2|重要支撑}}、{{3|补充提醒}} 分级高亮，正文中的关键概念首次出现时写成 {{概念|术语}}，不要嵌套。';

export const CONCEPT_STYLE_RULES = '；排版与表达：只输出最终解释，不输出思考过程、推理草稿或元评论；严格按约定语法成对书写高亮和概念标记，不输出未闭合标记，不把标记放进代码块；公式从简，行内公式只用 $...$，不要在句子中间塞 $$...$$，公式里不要写中文，不要使用 Unicode 上下标字符（如 W₀）；不要杜撰引用标记、编号或来源。';

export const ANSWER_CONCEPT_MARKUP_RULES = '；正文标记：按重要性使用 {{1|核心结论}}、{{2|重要支撑}}、{{3|补充提醒}} 做分级高亮；只把真正值得进一步解释的概念术语在正文首次出现时写成 {{概念|术语}}，没有就省略，不要为了凑数添加概念，也不要高亮句子或整段说明。这些 {{概念|...}} 标记会被概念图用来引出后续概念。';

export const DEFAULT_CONCEPT_PROMPT = '请解释「{name}」这个概念。尽可能简短，贴合原问题，不递归解释其他术语。用 {{概念|术语}} 标记值得继续了解的概念。后续概念数量在 {minConcepts} 到 {maxConcepts} 个之间。';

export function modeCounts(prefs, mode) {
  return mode === 'explore'
    ? normalizeConceptCounts(prefs.exploreMin ?? 5, prefs.exploreMax ?? 8)
    : normalizeConceptCounts(prefs.focusMin ?? 0, prefs.focusMax ?? 6);
}

export function normalizeConceptFontSize(value, fallback = CONCEPT_FONT_DEFAULT) {
  const numeric = typeof value === 'number' ? value : (typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN);
  if (!Number.isFinite(numeric)) return fallback;
  return Math.round(Math.max(CONCEPT_FONT_MIN, Math.min(CONCEPT_FONT_MAX, numeric)));
}

function numericOrFallback(value, fallback) {
  const numeric = typeof value === 'number' ? value : (typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN);
  return Number.isFinite(numeric) ? Math.round(numeric) : fallback;
}

export function normalizeConceptMinCount(value, fallback = CONCEPT_MIN_COUNT_DEFAULT) {
  const numeric = numericOrFallback(value, fallback);
  return Math.max(CONCEPT_COUNT_MIN_LIMIT, Math.min(CONCEPT_COUNT_MAX_LIMIT, numeric));
}

export function normalizeConceptMaxCount(value, fallback = CONCEPT_MAX_COUNT_DEFAULT, minValue = CONCEPT_MIN_COUNT_DEFAULT) {
  const minimum = normalizeConceptMinCount(minValue);
  const numeric = numericOrFallback(value, fallback);
  return Math.max(minimum, Math.min(CONCEPT_COUNT_MAX_LIMIT, numeric));
}

export function normalizeConceptCounts(minValue, maxValue) {
  const min = normalizeConceptMinCount(minValue);
  const max = normalizeConceptMaxCount(maxValue, CONCEPT_MAX_COUNT_DEFAULT, min);
  return { min, max };
}

function cleanTemplate(value, maxChars) {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  if (trimmed === '') return '';
  return trimmed.slice(0, maxChars);
}

function fillCountPlaceholders(text, counts) {
  return String(text)
    .replace(/\{\s*minConcepts\s*\}/g, String(counts.min))
    .replace(/\{\s*maxConcepts\s*\}/g, String(counts.max));
}

/**
 * Fill the user's concept prompt template. Empty templates use the default.
 * A template without a placeholder gets an explicit concept name appended so
 * editing the template cannot silently regenerate the wrong concept.
 */
export function renderConceptPrompt(template, term) {
  const name = String(term === undefined || term === null ? '' : term).trim();
  const cleaned = cleanTemplate(template, MAX_CONCEPT_PROMPT_CHARS);
  const source = cleaned === '' ? DEFAULT_CONCEPT_PROMPT : cleaned;
  const placeholder = /\{\{\s*name\s*\}\}|\{\s*name\s*\}|\{\s*concept\s*\}/g;
  if (!placeholder.test(source)) return source + '\n\n需要解释的概念：' + name;
  placeholder.lastIndex = 0;
  return source.replace(placeholder, () => name);
}

export function conceptRequestFor(term, prefs = {}, fallbackMethod = DEFAULT_CONCEPT_METHOD, mode = 'focus') {
  const name = String(term ?? '').trim();
  const counts = modeCounts(prefs, mode);
  const method = cleanTemplate(prefs.conceptMethod, MAX_CONCEPT_METHOD_CHARS) || fallbackMethod;
  return {
    name,
    prompt: fillCountPlaceholders(renderConceptPrompt(prefs.conceptPrompt, name), counts),
    method: fillCountPlaceholders(method, counts),
    minConcepts: counts.min,
    maxConcepts: counts.max,
  };
}

// An optional final line keeps the explanation stream immediately readable.
export function splitTopic(text) {
  const match = /\n\s*【主题】[：:]?\s*([^\r\n]*)\s*$/u.exec(text);
  if (!match || !text.slice(0, match.index).trim()) return { text, title: '' };
  const title = match[1].trim();
  return { text: text.slice(0, match.index).trimEnd(),
    title: /^[^{}【】$<>？?]{2,24}$/u.test(title) ? title : '' };
}
