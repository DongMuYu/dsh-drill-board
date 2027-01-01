import { DEFAULT_PREFS, HIGHLIGHT_COLORS, STORAGE_MODEL } from './shared.js';
import { store } from './state.js';
import { clamp, makeFetcher } from './util.js';
import { helperRoute } from './detached-window.js';
import { MAX_CONCEPT_METHOD_CHARS, MAX_CONCEPT_PROMPT_CHARS, modeCounts, normalizeConceptFontSize } from './concept-generation.js';

export function readModelChoice() {
      try {
        if (typeof localStorage === 'undefined') return null;
        const raw = localStorage.getItem(STORAGE_MODEL);
        if (raw === null || raw === '') return null;
        const parsed = JSON.parse(raw);
        if (parsed === null || typeof parsed !== 'object') return null;
        if (typeof parsed.provider !== 'string' || parsed.provider === '') return null;
        if (typeof parsed.model !== 'string' || parsed.model === '') return null;
        return { provider: parsed.provider, model: parsed.model };
      } catch (error) {
        return null;
      }
    }

export function writeModelChoice(choice) {
      try {
        if (typeof localStorage === 'undefined') return;
        if (choice === null || choice === undefined) localStorage.removeItem(STORAGE_MODEL);
        else localStorage.setItem(STORAGE_MODEL, JSON.stringify({ provider: choice.provider, model: choice.model }));
      } catch (error) {
        /* local persistence is best effort */
      }
    }

export function normalizePrefs(saved) {      const source = saved && typeof saved === 'object' ? saved : {};
      // Prefs written before the frosted-surface fix used a different opacity
      // model; reset once so the visible default actually applies.
      // Version 2 shipped before the window-mode preference existed. Keep its
      // saved appearance/preset fields, but migrate its implicit embedded view
      // to the new standalone default. Version 3 stores an explicit choice.
      if (source.version !== 2 && source.version !== 3) return Object.assign({}, DEFAULT_PREFS);
      const alpha = typeof source.idleAlpha === 'number' && Number.isFinite(source.idleAlpha) ? source.idleAlpha : DEFAULT_PREFS.idleAlpha;
      const blur = typeof source.blur === 'number' && Number.isFinite(source.blur) ? source.blur : DEFAULT_PREFS.blur;
      const highlightColor = typeof source.highlightColor === 'string' && HIGHLIGHT_COLORS[source.highlightColor] !== undefined
        ? source.highlightColor
        : DEFAULT_PREFS.highlightColor;
      const citationStyle = source.citationStyle === 'underline' ? 'underline' : 'highlight';
      const presets = Array.isArray(source.presets)
        ? source.presets.filter((item) => typeof item === 'string' && item.trim() !== '').slice(0, 8).map((item) => item.trim().slice(0, 200))
        : [];
      const conceptPrompt = typeof source.conceptPrompt === 'string' && source.conceptPrompt.trim() !== ''
        ? source.conceptPrompt.trim().slice(0, MAX_CONCEPT_PROMPT_CHARS)
        : '';
      const conceptMethod = typeof source.conceptMethod === 'string' && source.conceptMethod.trim() !== ''
        ? source.conceptMethod.trim().slice(0, MAX_CONCEPT_METHOD_CHARS)
        : '';
      const focus = modeCounts(source, 'focus');
      const explore = modeCounts(source, 'explore');
      return {
        version: DEFAULT_PREFS.version,
        windowMode: source.version === 3 && source.windowMode === 'embedded' ? 'embedded' : 'standalone',
        autoFade: source.autoFade !== false,
        dailyLimit: Number(source.dailyLimit) > 0 ? Number(source.dailyLimit) : 0,
        idleAlpha: clamp(alpha, 0.4, 1),
        hoverRestore: source.hoverRestore !== false,
        blur: clamp(blur, 0, 24),
        overallFade: source.overallFade === true,
        highlightColor,
        highlightAsked: source.highlightAsked !== false,
        citationStyle,
        sidebarFolders: source.sidebarFolders === true,
        presets,
        conceptFontSize: normalizeConceptFontSize(source.conceptFontSize),
        focusMin: focus.min, focusMax: focus.max,
        exploreMin: explore.min, exploreMax: explore.max,
        conceptPrompt,
        conceptMethod,
      };
    }

    /* Shared Host settings: lets the conversation model edit the drill board
     * through the `drill_board_settings` tool and lets this page pick the
     * change up without a reload. */
    export let appliedSettingsSignature = '';

export async function pushDrillSettings(patch) {
      try {
        const fetcher = makeFetcher();
        if (fetcher === undefined) return;
        const target = helperRoute('/dsh-drill/settings');
        const response = await fetcher(target.url, {
          method: 'POST',
          headers: { 'content-type': 'application/json', ...target.headers },
          body: JSON.stringify({ patch }),
        });
        return response.ok;
      } catch (error) {
        return false;
      }
    }

export function applyDrillSettings(settings) {
      if (settings === null || settings === undefined || typeof settings !== 'object') return;
      const signature = JSON.stringify({
        prefs: settings.prefs !== undefined ? settings.prefs : null,
        presets: settings.presets !== undefined ? settings.presets : null,
        model: settings.model !== undefined ? settings.model : null,
      });
      if (signature === appliedSettingsSignature) return;
      appliedSettingsSignature = signature;
      try {
        const current = store.ui().prefs || DEFAULT_PREFS;
        const patch = {};
        if (settings.prefs !== null && settings.prefs !== undefined && typeof settings.prefs === 'object') Object.assign(patch, settings.prefs);
        if (Array.isArray(settings.presets)) patch.presets = settings.presets;
        if (Object.keys(patch).length > 0) {
          store.updateUi({ prefs: normalizePrefs(Object.assign({}, current, patch)) });
        }
        if (settings.model !== null && settings.model !== undefined
          && typeof settings.model.provider === 'string' && typeof settings.model.model === 'string') {
          writeModelChoice({ provider: settings.model.provider, model: settings.model.model });
          try {
            window.dispatchEvent(new CustomEvent('dsh-drill:model-changed'));
          } catch (error) {
            /* ignore */
          }
        }
      } catch (error) {
        /* ignore malformed shared settings */
      }
    }

export function pullDrillSettings() {
      try {
        const fetcher = makeFetcher();
        if (fetcher === undefined) return;
        const target = helperRoute('/dsh-drill/settings');
        fetcher(target.url, { method: 'GET', headers: target.headers })
          .then((response) => (response.ok ? response.json() : null))
          .then((data) => {
            if (data !== null && data !== undefined && data.ok === true) {
              applyDrillSettings(data.settings);
              if (data.spending && JSON.stringify(data.spending) !== JSON.stringify(store.ui().spending)) {
                store.updateUi({ spending: data.spending });
              }
            }
          })
          .catch(() => {});
      } catch (error) {
        /* ignore */
      }
    }
