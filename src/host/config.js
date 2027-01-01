/**
 * Host half of the drill-board bundle.
 *
 * Serves loopback-only HTTP routes for the inline follow-up panel:
 * - POST /dsh-drill/stream  Server-Sent Events: text deltas, then done/error.
 * - POST /dsh-drill/ask     Legacy one-shot JSON answer (kept for older clients).
 * - POST /dsh-drill/state   Durable board/thread state load & save (JSON file
 *                           under the profile's plugin-data directory).
 *
 * Answers are produced by the configured default model and never become a
 * Conversation turn; the panel owns their persistence.
 */

export const ASK_ROUTE = '/dsh-drill/ask';

export const STREAM_ROUTE = '/dsh-drill/stream';

export const MODELS_ROUTE = '/dsh-drill/models';

export const SETTINGS_ROUTE = '/dsh-drill/settings';


export const STATE_ROUTE = '/dsh-drill/state';

export const RESOURCES_ROUTE = '/dsh-drill/resources';

export const KG_CONFIG_ROUTE = '/dsh-kg/config';

export const KG_STATE_ROUTE = '/dsh-kg/state';

export const KG_INGEST_ROUTE = '/dsh-kg/ingest';

export const KG_QUEUE_ROUTE = '/dsh-kg/queue';

export const KG_RUN_ROUTE = '/dsh-kg/run';

export const KG_QUEUE_LIMIT = 300;

export const KG_MAX_CONTENT_CHARS = 14000;

export const MAX_BODY_BYTES = 256 * 1024;

/* Raised from 2 MB: the old limit rejected Chinese text after ~700k
 * characters because it counted UTF-16 code units, and losing state silently was
 * the worst failure mode. The client trims at 1.5 MB first; this is the hard
 * server ceiling. */
export const MAX_STATE_BYTES = 8 * 1024 * 1024;

export const MAX_KG_GRAPH_BYTES = 8 * 1024 * 1024;

/**
 * Knowledge-graph job configuration. The extraction model and every cost /
 * schedule limit are user-editable through GET/POST /dsh-kg/config and the
 * dedicated Knowledge Graph page; nothing here is hard-wired.
 */

export const DEFAULT_KG_CONFIG = {
  version: 1,
  enabled: false,
  schedule: { time: '05:00', timeZone: 'local' },
  /* the old default named a model some profiles cannot route, so every
   * run wasted a call before falling back. deepseek-flash is the routable one. */
  model: { provider: 'deepseek-account', name: 'deepseek-flash' },
  budget: { dailyCny: 2, maxInputTokens: 300000, maxOutputTokens: 100000 },
  scope: { allWorkspaces: true, excludeSessionIds: [] },
  ingest: { enabled: true, minPending: 3, intervalMinutes: 10, maxPerRun: 6 },
};

export const MAX_QUESTION_CHARS = 2000;

export const MAX_QUOTE_CHARS = 4000;

export const MAX_CONTEXT_CHARS = 16000;

export const MAX_ANSWER_TOKENS = 4000;

export const SYSTEM_PROMPT = [
  '你是 DeepSeek Harness 的助手。用户正在阅读你之前的回答，并就其中一点提出追问。',
  '第一原则：遵从用户这次问题里的提示词和要求。如果用户要求展开、详细说明、多讲一点，就充分展开，不要为了简短省略必要内容。',
  '按问题复杂度决定篇幅：简单的是非/定义类问题用 1-2 句直接给结论；需要解释原因、机制、步骤、区别、适用条件的问题，给 3-6 句或少量条目的结构化作答；复杂度高或用户明确要求详细时，可以更长。',
  '保持聚焦：只围绕这个问题展开，结论先给出，再按需要补充理由或条件；不复述问题、不寒暄、不引入无关内容。',
  '需要时可以用小标题或短列表；关键词可以用 **加粗**；数学公式用 $...$（行内）或 $$...$$（独立成行）表示。',
  '举例时用最小的具体数值算例（如 n=3、2×2），按常规通用方法一步步计算，不要用奇异特殊情况、特殊构造或特判代替常规方法。',
  '排版与表达：先用一句通俗的话说清直觉或结论，再按需要给严格定义/公式；公式从简，一句话能说清就不写公式；行内公式只用 $...$，不要在一句话中间塞 $$...$$ 块公式，公式里不要写中文；不要使用 Unicode 上下标字符，请用 LaTeX 形式（如 W_0）；每个新符号首次出现时说明含义；长公式拆成多行或分步写，避免超长单行公式撑出可视区域。回答长度要匹配问题复杂度：简单问题简短，复杂问题才分点展开，别堆砌术语和公式。',
  '只输出最终答案：不要输出思考过程、推理草稿、自我纠正，也不要写"根据您提供的上下文/用户问题/基于以上逻辑/最稳妥的做法"这类元评论；不要自问自答或写"如果…则…"的分支猜测；上下文不足时直接用一两句说明不确定并给最可能的简短解释；不要杜撰引用标记、编号或来源。',
].join('');
