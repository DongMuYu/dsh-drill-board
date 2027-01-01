import React from 'react';
export { React };
import {
  CONCEPT_MAX_COUNT_DEFAULT,
  CONCEPT_MIN_COUNT_DEFAULT,
  CONCEPT_FONT_DEFAULT,
  DEFAULT_CONCEPT_PROMPT,
  conceptRequestFor,
  normalizeConceptCounts,
  normalizeConceptFontSize,
  renderConceptPrompt,
} from './concept-generation.js';

export const h = React.createElement;

export {
  CONCEPT_FONT_DEFAULT,
  CONCEPT_FONT_MAX,
  CONCEPT_FONT_MIN,
  CONCEPT_MAX_COUNT_DEFAULT,
  CONCEPT_MIN_COUNT_DEFAULT,
  CONCEPT_COUNT_MAX_LIMIT,
  CONCEPT_COUNT_MIN_LIMIT,
  DEFAULT_CONCEPT_PROMPT,
  EXAMPLE_ANSWER_REQUEST,
  FOLLOWUP_ANSWER_REQUEST,
  MAX_CONCEPT_METHOD_CHARS,
  MAX_CONCEPT_PROMPT_CHARS,
  conceptRequestFor,
  normalizeConceptCounts,
  normalizeConceptMaxCount,
  normalizeConceptMinCount,
  normalizeConceptFontSize,
  renderConceptPrompt,
} from './concept-generation.js';

export const NS = 'drill';

export const STORAGE_UI = 'dsh.drill-board.v2.ui';

export const STORAGE_SESSION = 'dsh.drill-board.v2.session.';

export const STORAGE_SESSION_V3 = 'dsh.drill-board.v3.session.';

export const STORAGE_MODEL = 'dsh.drill-board.v3.model';

export const ASK_ROUTE = '/dsh-drill/ask';

export const STREAM_ROUTE = '/dsh-drill/stream';

export const MODELS_ROUTE = '/dsh-drill/models';

export const STATE_ROUTE = '/dsh-drill/state';
export const RESOURCES_ROUTE = '/dsh-drill/resources';

export const KG_CONFIG_ROUTE = '/dsh-kg/config';

export const KG_STATE_ROUTE = '/dsh-kg/state';

export const KG_INGEST_ROUTE = '/dsh-kg/ingest';

export const KG_QUEUE_ROUTE = '/dsh-kg/queue';

export const KG_RUN_ROUTE = '/dsh-kg/run';

export const KB_PAGE_KEY = 'knowledge-graph';

export const DEFAULT_KB_CONFIG = {
      version: 1,
      enabled: false,
      schedule: { time: '05:00', timeZone: 'local' },
      model: { provider: 'deepseek-account', name: 'deepseek-flash' },
      budget: { dailyCny: 2, maxInputTokens: 300000, maxOutputTokens: 100000 },
      scope: { allWorkspaces: true, excludeSessionIds: [] },
      ingest: { enabled: true, minPending: 3, intervalMinutes: 10, maxPerRun: 6 },
    };

export const LOCAL_KB_CONFIG = 'dsh.kb.config.v1';

export const MAX_ANCHOR_CHARS = 8000;

export const MAX_ENTRY_CHARS = 20000;

export const MAX_ENTRIES_PER_BOARD = 120;

export const MAX_BOARDS_PER_SESSION = 12;

export const MAX_BOARD_HISTORY = 20;

/* Client-side UTF-8 byte budget for one session state. 1.5 MB leaves headroom
 * under the Host limit (8 MB) and under the ~5 MB localStorage quota shared by
 * every session; state above this is trimmed before it is persisted. */
export const MAX_CLIENT_STATE_BYTES = 1.5 * 1024 * 1024;

export const CONCEPT_ANSWER_REQUEST = '（回答要求：我在问这个词/概念本身的意思。不要用「一句话直觉」这类标签开头，第一句直接从概念的全称或定义开始。先给定义，再补充关键性质或要点。要做「说文解字」：中文术语说明字面义、构词或来源；英文缩写第一次出现时给出英文全称、逐字母含义、中文译名，并说明它是首字母缩写、缩写词还是人名/地名/产品名；有提出者、年代或命名故事时用一句话交代，不确定就说不确定。如果解释中必须引入新的关键概念，不要递归展开；在正文末尾用「【概念分支】」列出所有值得继续追问的概念（去重，按重要程度排序），每行「概念名 — 一句话为什么值得展开」，不要只列前几条；没有就省略这一节。举例时请用最小的具体数值算例、按常规方法一步步算，不要用奇异特殊情况或特判。关键词可用 **加粗**；数学公式用 $...$ 或 $$...$$ 表示。）';

export function conceptExplainPrompt(term, prefs) {
  return conceptRequestFor(term, prefs, CONCEPT_ANSWER_REQUEST).prompt;
}

export const COMMON_STYLE_RULES = '；排版与表达：先用一句通俗的话说清直觉或结论，但不要以「一句话直觉」「一句话总结」「一句话定义」「简单来说」这类元标签开头，第一句直接给概念或结论本身；再按需要给严格定义/公式；公式从简，一句话能说清就不写公式；行内公式只用 $...$，不要在句子中间塞 $$...$$ 块公式，公式里不要写中文；不要使用 Unicode 上下标字符（如 W₀），请写成 LaTeX 形式 W_0；每个新符号第一次出现时用一句话说明含义；英文缩写或外来术语第一次出现时必须展开：缩写给英文全称和中文译名，说明命名由来或字面义，不能只把缩写重复一遍；长公式请拆成多行或分步写，避免一行超长公式撑出可视区域；长度匹配问题复杂度：简单问题简短，复杂问题才分点展开，不要堆砌术语和公式。只输出最终答案：不要输出思考过程、推理草稿、自我纠正或对用户/上下文的元评论（如"根据您提供的上下文""用户问题""基于以上逻辑""最稳妥的做法"），不要自问自答或写"如果…则…"的分支猜测；上下文不足时直接用一两句说明不确定并给最可能的简短解释，不要长篇推测；不要杜撰引用标记、编号或来源（如 [Qwen: ...][123]、[bold] 之类）。';

export const CONCEPT_QUESTION_PATTERN = /这是什么|是什么意思|什么意思|啥意思|什么含义|含义是什么|的定义|定义是什么|解释一下|解释下|什么是|是指什么|指的是什么|是谁|怎么理解|如何理解|概念是什么/;

export const EXAMPLE_QUESTION_PATTERN = /举个例子|举例|举个例|例子|算例|演示一下|演示下|代个数|具体数值|试一下/;

export function wantsConceptExplanation(questionText) {
      const text = String(questionText === undefined || questionText === null ? '' : questionText).trim();
      if (text === '') return false;
      if (text.length > 40) return false;
      if (text.indexOf('为什么') === 0) return false;
      return CONCEPT_QUESTION_PATTERN.test(text);
    }

export function wantsWorkedExample(questionText) {
      const text = String(questionText === undefined || questionText === null ? '' : questionText).trim();
      if (text === '') return false;
      if (text.length > 60) return false;
      return EXAMPLE_QUESTION_PATTERN.test(text);
    }

export const PROMPT_PRESET_KEYS = [
      'preset.analyze',
      'preset.what',
      'preset.why',
      'preset.example',
      'preset.compare',
      'preset.summary',
      'preset.howto',
      'preset.risk',
    ];

export const HIGHLIGHT_COLORS = {
      yellow: 'color-mix(in srgb, #f5c542 40%, transparent)',
      green: 'color-mix(in srgb, #56c271 36%, transparent)',
      blue: 'color-mix(in srgb, #5b9dff 34%, transparent)',
      pink: 'color-mix(in srgb, #f07ab0 34%, transparent)',
      none: 'transparent',
    };

export const HIGHLIGHT_KEYS = ['yellow', 'green', 'blue', 'pink', 'none'];

export const DEFAULT_PREFS = {
      dailyLimit: 0,
  version: 3,
  windowMode: 'standalone',
  autoFade: true,
      idleAlpha: 0.78,
      hoverRestore: true,
      blur: 12,
      overallFade: false,
      highlightColor: 'yellow',
      highlightAsked: true,
      citationStyle: 'highlight',
      sidebarFolders: false,
      presets: [],
      conceptFontSize: CONCEPT_FONT_DEFAULT,
      focusMin: 0, focusMax: 6, exploreMin: 5, exploreMax: 8,
      conceptPrompt: '',
      conceptMethod: '',
    };
