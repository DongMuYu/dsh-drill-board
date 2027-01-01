import { DEFAULT_KB_CONFIG, LOCAL_KB_CONFIG } from './shared.js';

export function normalizeKbConfig(raw) {
      const base = DEFAULT_KB_CONFIG;
      const source = raw && typeof raw === 'object' ? raw : {};
      const model = source.model && typeof source.model === 'object' ? source.model : {};
      const budget = source.budget && typeof source.budget === 'object' ? source.budget : {};
      const schedule = source.schedule && typeof source.schedule === 'object' ? source.schedule : {};
      const scope = source.scope && typeof source.scope === 'object' ? source.scope : {};
      const ingestRaw = source.ingest && typeof source.ingest === 'object' ? source.ingest : {};
      const numberIn = (value, fallback, min, max) => {
        const parsed = typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : fallback;
        return Math.min(max, Math.max(min, parsed));
      };
      return {
        version: 1,
        enabled: source.enabled === true,
        schedule: {
          time: typeof schedule.time === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(schedule.time.trim()) ? schedule.time.trim() : base.schedule.time,
          timeZone: typeof schedule.timeZone === 'string' && schedule.timeZone.trim() !== '' ? schedule.timeZone.trim().slice(0, 40) : base.schedule.timeZone,
        },
        model: {
          provider: typeof model.provider === 'string' && model.provider.trim() !== '' ? model.provider.trim().slice(0, 120) : base.model.provider,
          name: typeof model.name === 'string' && model.name.trim() !== '' ? model.name.trim().slice(0, 120) : base.model.name,
        },
        budget: {
          dailyCny: typeof budget.dailyCny === 'number' && Number.isFinite(budget.dailyCny) ? Math.min(50, Math.max(0.1, budget.dailyCny)) : base.budget.dailyCny,
          maxInputTokens: typeof budget.maxInputTokens === 'number' && Number.isFinite(budget.maxInputTokens) ? Math.min(2000000, Math.max(1000, Math.round(budget.maxInputTokens))) : base.budget.maxInputTokens,
          maxOutputTokens: typeof budget.maxOutputTokens === 'number' && Number.isFinite(budget.maxOutputTokens) ? Math.min(500000, Math.max(100, Math.round(budget.maxOutputTokens))) : base.budget.maxOutputTokens,
        },
        scope: {
          allWorkspaces: scope.allWorkspaces !== false,
          excludeSessionIds: Array.isArray(scope.excludeSessionIds)
            ? scope.excludeSessionIds.filter((id) => typeof id === 'string' && id.trim() !== '').slice(0, 100)
            : base.scope.excludeSessionIds,
        },
        /* saving the config from the page used to drop this field and reset
         * the background ingest cadence to its defaults. */
        ingest: {
          enabled: ingestRaw.enabled !== false,
          minPending: numberIn(ingestRaw.minPending, base.ingest.minPending, 1, 50),
          intervalMinutes: numberIn(ingestRaw.intervalMinutes, base.ingest.intervalMinutes, 1, 240),
          maxPerRun: numberIn(ingestRaw.maxPerRun, base.ingest.maxPerRun, 1, 12),
        },
      };
    }

export function readLocalKbConfig() {
      try {
        if (typeof localStorage === 'undefined') return null;
        const raw = localStorage.getItem(LOCAL_KB_CONFIG);
        if (raw === null) return null;
        const parsed = JSON.parse(raw);
        if (parsed === null || typeof parsed !== 'object') return null;
        return normalizeKbConfig(parsed);
      } catch (error) {
        return null;
      }
    }

export function writeLocalKbConfig(config) {
      try {
        if (typeof localStorage === 'undefined') return;
        localStorage.setItem(LOCAL_KB_CONFIG, JSON.stringify(config));
      } catch (error) {
        /* local persistence is best effort */
      }
    }
