/**
 * Host half of the drill-board bundle (composition root).
 *
 * Host modules in src/host/:
 * - config.js         routes, limits, default KG config, prompts
 * - http.js           body JSON, response helpers, origin/loopback guard
 * - state.js          durable session state (revisioned, .bak, byte budget)
 * - settings.js       shared drill-board settings
 * - llm.js            inline ask/stream routes
 * - kg-store.js       KG config/graph/queue persistence + lock + tombstones
 * - kg-extract.js     KG extraction, merge, ingest/run/queue routes
 * - schedule.js       background daily/interval scheduler
 *
 * Answers are produced by the configured default model and never become a
 * Conversation turn; the panel owns their persistence.
 */
import {
  ASK_ROUTE,
  KG_CONFIG_ROUTE,
  KG_INGEST_ROUTE,
  KG_QUEUE_ROUTE,
  KG_RUN_ROUTE,
  KG_STATE_ROUTE,
  MODELS_ROUTE,
  RESOURCES_ROUTE,
  SETTINGS_ROUTE,
  STATE_ROUTE,
  STREAM_ROUTE,
} from './src/host/config.js';
import { handleDrillSettings, mergeDrillSettings, readDrillSettings, writeDrillSettings } from './src/host/settings.js';
import { handleState } from './src/host/state.js';
import { handleResources } from './src/host/resources.js';
import { handleKgConfig, handleKgState } from './src/host/kg-store.js';
import { handleKgIngest, handleKgQueue, handleKgRun } from './src/host/kg-extract.js';
import { handleAsk, handleModels, handleStream } from './src/host/llm.js';
import { startKgScheduler } from './src/host/schedule.js';
import { registerDetachedWindow } from './src/host/detached.js';

/* Test-only exports: the Host loader ignores extra named exports. */
export {
  normalizeKgQueueItem as __normalizeKgQueueItem,
  parseKgExtraction as __parseKgExtraction,
  mergeKgExtraction as __mergeKgExtraction,
  scheduleTimeMinutes as __scheduleTimeMinutes,
  scheduleParts as __scheduleParts,
  dailyScheduleDue as __dailyScheduleDue,
  kgToday as __kgToday,
} from './src/host/kg-extract.js';
export { sanitizeKgConfig as __sanitizeKgConfig } from './src/host/kg-store.js';
export { buildOptions as __buildOptions } from './src/host/llm.js';
export { sanitizeDrillSettings as __sanitizeDrillSettings, mergeDrillSettings as __mergeDrillSettings } from './src/host/settings.js';
export { saveSessionState as __saveSessionState, readSessionStateRecord as __readSessionStateRecord } from './src/host/state.js';

export const inject = ['webServer'];

export function apply(ctx) {
  registerDetachedWindow(ctx);

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: SETTINGS_ROUTE,
    handler: (req, res) => handleDrillSettings(ctx, req, res),
  }), 'drill-board: shared settings route');

  ctx.inject(['tools'], (scope) => {
    scope.effect(() => scope.tools.register({
      name: 'drill_board_settings',
      description: '读取或修改 DSH 追问板（drill-board）插件的设置。用户要求调整追问板外观参数、下方快捷提问词、默认模型，或让 AI 直接改插件设置时调用。',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['get', 'update'], description: 'get 读取当前设置；update 用 patch 合并修改。' },
          patch: {
            type: 'object',
            additionalProperties: true,
            description: 'update 时的部分设置：prefs 为显示参数对象（如 autoFade、idleAlpha、blur、highlightAsked、citationStyle、presets 等），presets 为快捷提问词字符串数组，model 为 {provider, model}。',
          },
        },
        required: ['action'],
        additionalProperties: false,
      },
      output: {
        schema: {
          type: 'object',
          properties: { ok: { type: 'boolean' }, settings: { type: 'object' } },
          required: ['ok'],
        },
        render: (_args, value) => [{
          type: 'text',
          text: value !== null && value !== undefined && value.ok === true
            ? '追问板设置：' + JSON.stringify(value.settings)
            : '追问板设置读取/更新失败',
        }],
      },
      async execute(args) {
        const action = args !== null && args !== undefined && args.action === 'update' ? 'update' : 'get';
        let settings = await readDrillSettings();
        if (action === 'update') {
          settings = mergeDrillSettings(settings, args !== null && args !== undefined ? args.patch : undefined);
          await writeDrillSettings(settings);
        }
        return { ok: true, settings };
      },
    }), 'drill-board: settings tool');
  });

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: MODELS_ROUTE,
    handler: (req, res) => handleModels(ctx, req, res),
  }), 'drill-board: model catalog route');

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: STREAM_ROUTE,
    handler: (req, res) => handleStream(ctx, req, res),
  }), 'drill-board: inline ask stream route');

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: ASK_ROUTE,
    handler: (req, res) => handleAsk(ctx, req, res),
  }), 'drill-board: inline ask route');

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: STATE_ROUTE,
    handler: (req, res) => handleState(ctx, req, res),
  }), 'drill-board: board state route');

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: RESOURCES_ROUTE,
    handler: (req, res) => handleResources(ctx, req, res),
  }), 'drill-board: shared resources route');

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: KG_CONFIG_ROUTE,
    handler: (req, res) => handleKgConfig(ctx, req, res),
  }), 'drill-board: knowledge graph config route');

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: KG_STATE_ROUTE,
    handler: (req, res) => handleKgState(ctx, req, res),
  }), 'drill-board: knowledge graph state route');

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: KG_INGEST_ROUTE,
    handler: (req, res) => handleKgIngest(ctx, req, res),
  }), 'drill-board: knowledge graph ingest route');

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: KG_QUEUE_ROUTE,
    handler: (req, res) => handleKgQueue(ctx, req, res),
  }), 'drill-board: knowledge graph queue route');

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: KG_RUN_ROUTE,
    handler: (req, res) => handleKgRun(ctx, req, res),
  }), 'drill-board: knowledge graph run route');

  ctx.effect(() => startKgScheduler(ctx), 'drill-board: knowledge graph auto ingest + daily schedule');
}
