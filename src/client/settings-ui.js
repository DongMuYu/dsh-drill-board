import { React, h } from './shared.js';
import { useRevision } from './diagnostics.js';
import { IconAsk } from './icons.js';
import {
  CONCEPT_COUNT_MAX_LIMIT,
  CONCEPT_FONT_MAX,
  CONCEPT_FONT_MIN,
  DEFAULT_CONCEPT_PROMPT,
  DEFAULT_PREFS,
  HIGHLIGHT_COLORS,
  HIGHLIGHT_KEYS,
  MAX_CONCEPT_METHOD_CHARS,
  MAX_CONCEPT_PROMPT_CHARS,
  normalizeConceptCounts,
  normalizeConceptFontSize,
} from './shared.js';
import { DEFAULT_CONCEPT_METHOD, modeCounts } from './concept-generation.js';
import { store } from './state.js';
import { pushDrillSettings } from './prefs.js';
import { useConfirm } from './confirm-dialog.js';

export function PrefsRows(props) {
      const t = props.t;
      const prefs = props.prefs;
      const onChange = props.onChange;
      const confirm = useConfirm();
      const [limitError, setLimitError] = React.useState(false);
      const savedConceptPrompt = typeof prefs.conceptPrompt === 'string' && prefs.conceptPrompt.trim() !== ''
        ? prefs.conceptPrompt
        : DEFAULT_CONCEPT_PROMPT;
      const savedConceptMethod = typeof prefs.conceptMethod === 'string' && prefs.conceptMethod.trim() !== ''
        ? prefs.conceptMethod
        : DEFAULT_CONCEPT_METHOD;
      const [conceptPromptDraft, setConceptPromptDraft] = React.useState(savedConceptPrompt);
      const [conceptMethodDraft, setConceptMethodDraft] = React.useState(savedConceptMethod);
      const [conceptSaved, setConceptSaved] = React.useState(false);
      React.useEffect(() => {
        setConceptPromptDraft(savedConceptPrompt);
      }, [savedConceptPrompt]);
      React.useEffect(() => {
        setConceptMethodDraft(savedConceptMethod);
      }, [savedConceptMethod]);
      const conceptFontSize = normalizeConceptFontSize(prefs.conceptFontSize);
      function countRow(mode) {
        const label = t('study.' + mode);
        const counts = modeCounts(prefs, mode);
        const input = side => h('select', {
          className: 'dsh-drill-concept-count-input', value: counts[side],
          'aria-label': label + ' ' + t(side === 'min' ? 'panel.conceptMinCount' : 'panel.conceptMaxCount'),
          onChange: event => {
            const n = Number(event.target.value);
            const next = side === 'min' ? normalizeConceptCounts(n, counts.max) : normalizeConceptCounts(Math.min(n, counts.min), n);
            onChange({ [mode + 'Min']: next.min, [mode + 'Max']: next.max });
          },
        }, Array.from({ length: CONCEPT_COUNT_MAX_LIMIT + 1 }, (_, n) => h('option', { key: n, value: n }, n)));
        return row(label, h('span', null, input('min'), ' – ', input('max')));
      }
      function saveConceptGeneration() {
        const nextPrompt = conceptPromptDraft.trim() === '' ? '' : conceptPromptDraft.trim().slice(0, MAX_CONCEPT_PROMPT_CHARS);
        const nextMethod = conceptMethodDraft.trim() === '' ? '' : conceptMethodDraft.trim().slice(0, MAX_CONCEPT_METHOD_CHARS);
        onChange({ conceptPrompt: nextPrompt, conceptMethod: nextMethod });
        setConceptPromptDraft(nextPrompt === '' ? DEFAULT_CONCEPT_PROMPT : nextPrompt);
        setConceptMethodDraft(nextMethod === '' ? DEFAULT_CONCEPT_METHOD : nextMethod);
        setConceptSaved(true);
      }
      function resetConceptGeneration() {
        onChange({ conceptPrompt: '', conceptMethod: '' });
        setConceptPromptDraft(DEFAULT_CONCEPT_PROMPT);
        setConceptMethodDraft(DEFAULT_CONCEPT_METHOD);
        setConceptSaved(true);
      }
      function requestResetConceptGeneration() {
        void confirm.ask({
          title: t('panel.conceptResetTitle'),
          message: t('panel.conceptResetConfirm'),
          confirmLabel: t('panel.conceptResetAction'),
          cancelLabel: t('confirm.cancel'),
          danger: true,
        }).then((accepted) => {
          if (accepted) resetConceptGeneration();
        });
      }
      function requestResetPrefs() {
        void confirm.ask({
          title: t('panel.resetPrefsTitle'),
          message: t('panel.resetPrefsConfirm'),
          confirmLabel: t('panel.resetPrefsAction'),
          cancelLabel: t('confirm.cancel'),
          danger: true,
        }).then((accepted) => {
          if (!accepted) return;
          setConceptPromptDraft(DEFAULT_CONCEPT_PROMPT);
          setConceptMethodDraft(DEFAULT_CONCEPT_METHOD);
          setConceptSaved(false);
          onChange(Object.assign({}, DEFAULT_PREFS));
        });
      }
      function row(label, control, hintKey) {
        return h('div', { className: 'dsh-drill-pref-row', key: label },
          h('span', { className: 'dsh-drill-pref-label' }, label),
          control,
          hintKey ? h('span', { className: 'dsh-drill-pref-hint' }, t(hintKey)) : null
        );
      }
      function toggle(value, onToggle, label) {
        return h('button', {
          type: 'button',
          role: 'switch',
          'aria-checked': value ? 'true' : 'false',
          'aria-label': label,
          className: value ? 'dsh-drill-switch on' : 'dsh-drill-switch',
          onClick: () => onToggle(!value),
        }, h('span', { className: 'dsh-drill-switch-knob' }));
      }
      return h('div', { className: 'dsh-drill-settings-rows' },
        row('每日限额（元）', h('input', {
          key: String(prefs.dailyLimit || 0), type: 'number', min: 0, step: 'any',
          style: { width: '7em' }, placeholder: '不限额', 'aria-label': '每日限额（元）',
          defaultValue: prefs.dailyLimit || '',
          onKeyDown: e => { if (e.key === 'Enter') e.currentTarget.blur(); },
          onBlur: async e => {
            const field = e.currentTarget;
            if (!field.validity.valid) { field.value = prefs.dailyLimit || ''; return; }
            const dailyLimit = Number(field.value) || 0;
            if (dailyLimit === (prefs.dailyLimit || 0)) return;
            const saved = await pushDrillSettings({ prefs: { dailyLimit } });
            setLimitError(!saved);
            if (saved) store.updateUi({ prefs: { ...store.ui().prefs, dailyLimit } });
            else field.value = prefs.dailyLimit || '';
          },
        })),
        limitError && h('small', { role: 'alert' }, '限额未保存，请重新设置。'),
        h('small', null, '留空或填 0 不限额。北京时间每日重置，按 DeepSeek 峰谷价估算，达到后暂停新请求。未计价调用不计入限额。'),
        h('div', { className: 'dsh-drill-pref-section-title', key: 'concept-settings-title' }, t('panel.conceptSection')),
        row(t('panel.conceptFontSize'),
          h(React.Fragment, null,
            h('input', {
              type: 'range', min: String(CONCEPT_FONT_MIN), max: String(CONCEPT_FONT_MAX), step: '1',
              value: String(conceptFontSize),
              'aria-label': t('panel.conceptFontSize'),
              onChange: (event) => onChange({ conceptFontSize: normalizeConceptFontSize(event.target.value) }),
            }),
            h('span', { className: 'dsh-drill-pref-value' }, conceptFontSize + 'px')
          ), 'panel.conceptFontHint'),
        countRow('focus'),
        countRow('explore'),
        h('small', null, t('panel.conceptCountHint')),
        h('div', { className: 'dsh-drill-concept-settings', key: 'concept-generation-settings' },
          h('div', { className: 'dsh-drill-concept-field' },
            h('span', { className: 'dsh-drill-concept-field-label' }, t('panel.conceptPrompt')),
            h('textarea', {
              className: 'dsh-drill-concept-textarea',
              rows: 5,
              maxLength: MAX_CONCEPT_PROMPT_CHARS,
              spellCheck: false,
              value: conceptPromptDraft,
              'aria-label': t('panel.conceptPrompt'),
              onChange: (event) => { setConceptPromptDraft(event.target.value); setConceptSaved(false); },
            }),
            h('span', { className: 'dsh-drill-pref-hint' }, t('panel.conceptPromptHint'))
          ),
          h('div', { className: 'dsh-drill-concept-field' },
            h('span', { className: 'dsh-drill-concept-field-label' }, t('panel.conceptMethod')),
            h('textarea', {
              className: 'dsh-drill-concept-textarea',
              rows: 4,
              maxLength: MAX_CONCEPT_METHOD_CHARS,
              spellCheck: false,
              value: conceptMethodDraft,
              'aria-label': t('panel.conceptMethod'),
              onChange: (event) => { setConceptMethodDraft(event.target.value); setConceptSaved(false); },
            }),
            h('span', { className: 'dsh-drill-pref-hint' }, t('panel.conceptMethodHint'))
          ),
          h('div', { className: 'dsh-drill-concept-actions' },
            h('button', { type: 'button', className: 'dsh-drill-btn dsh-drill-concept-save', onClick: saveConceptGeneration }, t('panel.conceptSave')),
            h('button', { type: 'button', className: 'dsh-drill-btn ghost', onClick: requestResetConceptGeneration }, t('panel.conceptResetGeneration')),
            conceptSaved
              ? h('span', { className: 'dsh-drill-concept-status', role: 'status' }, t('panel.conceptSaved'))
              : null
          )
        ),
        row(t('panel.windowMode'),
          h('div', { className: 'dsh-drill-style-toggle' },
            h('button', {
              type: 'button',
              className: prefs.windowMode !== 'standalone' ? 'dsh-drill-style-btn on' : 'dsh-drill-style-btn',
              'aria-pressed': prefs.windowMode !== 'standalone' ? 'true' : 'false',
              onClick: () => onChange({ windowMode: 'embedded' }),
            }, t('panel.windowModeEmbedded')),
            h('button', {
              type: 'button',
              className: prefs.windowMode === 'standalone' ? 'dsh-drill-style-btn on' : 'dsh-drill-style-btn',
              'aria-pressed': prefs.windowMode === 'standalone' ? 'true' : 'false',
              onClick: () => onChange({ windowMode: 'standalone' }),
            }, t('panel.windowModeStandalone'))
          ), 'panel.windowModeHint'),
        row(t('panel.autoFade'), toggle(prefs.autoFade !== false, (next) => onChange({ autoFade: next }), t('panel.autoFade'))),
        row(t('panel.idleAlpha'),
          h(React.Fragment, null,
            h('input', {
              type: 'range', min: '40', max: '100', step: '1',
              value: String(Math.round(prefs.idleAlpha * 100)),
              'aria-label': t('panel.idleAlpha'),
              onChange: (event) => onChange({ idleAlpha: Number(event.target.value) / 100 }),
            }),
            h('span', { className: 'dsh-drill-pref-value' }, Math.round(prefs.idleAlpha * 100) + '%')
          )
        ),
        row(t('panel.hoverRestore'), toggle(prefs.hoverRestore !== false, (next) => onChange({ hoverRestore: next }), t('panel.hoverRestore'))),
        row(t('panel.blur'),
          h(React.Fragment, null,
            h('input', {
              type: 'range', min: '0', max: '24', step: '1',
              value: String(Math.round(prefs.blur)),
              'aria-label': t('panel.blur'),
              onChange: (event) => onChange({ blur: Number(event.target.value) }),
            }),
            h('span', { className: 'dsh-drill-pref-value' }, Math.round(prefs.blur) + 'px')
          )
        ),
        row(t('panel.highlight'),
          h('div', { className: 'dsh-drill-swatches' },
            HIGHLIGHT_KEYS.map((key) => {
              const labelKey = 'panel.highlight' + key.charAt(0).toUpperCase() + key.slice(1);
              return h('button', {
                key,
                type: 'button',
                className: prefs.highlightColor === key ? 'dsh-drill-swatch on' : 'dsh-drill-swatch',
                title: t(labelKey),
                'aria-label': t(labelKey),
                'aria-pressed': prefs.highlightColor === key ? 'true' : 'false',
                style: { background: HIGHLIGHT_COLORS[key] },
                onClick: () => onChange({ highlightColor: key }),
              }, key === 'none' ? '×' : null);
            })
          )
        ),
        row(t('panel.overallFade'), toggle(prefs.overallFade === true, (next) => onChange({ overallFade: next }), t('panel.overallFade')), 'panel.overallFadeHint'),
        row(t('panel.highlightAsked'), toggle(prefs.highlightAsked !== false, (next) => onChange({ highlightAsked: next }), t('panel.highlightAsked')), 'panel.highlightAskedHint'),
        row(t('panel.citationStyle'),
          h('div', { className: 'dsh-drill-style-toggle' },
            h('button', {
              type: 'button',
              className: prefs.citationStyle !== 'underline' ? 'dsh-drill-style-btn on' : 'dsh-drill-style-btn',
              title: t('panel.citationStyleHighlight'),
              'aria-pressed': prefs.citationStyle !== 'underline' ? 'true' : 'false',
              onClick: () => onChange({ citationStyle: 'highlight' }),
            }, t('panel.citationStyleHighlight')),
            h('button', {
              type: 'button',
              className: prefs.citationStyle === 'underline' ? 'dsh-drill-style-btn on' : 'dsh-drill-style-btn',
              title: t('panel.citationStyleUnderline'),
              'aria-pressed': prefs.citationStyle === 'underline' ? 'true' : 'false',
              onClick: () => onChange({ citationStyle: 'underline' }),
            }, t('panel.citationStyleUnderline'))
          ), 'panel.citationStyleHint'),
        h('div', { className: 'dsh-drill-pref-actions' },
          h('button', { type: 'button', className: 'dsh-drill-btn', onClick: requestResetPrefs }, t('panel.resetPrefs'))
        ),
        confirm.dialog
      );
    }

export function createSettingsUi(shared) {
  const { pickT } = shared;
function DrillSettings(props) {
        const T = pickT(props);
        useRevision();
        const prefs = store.ui().prefs || DEFAULT_PREFS;
        function update(patch) {
          store.updateUi({ prefs: Object.assign({}, store.ui().prefs || DEFAULT_PREFS, patch) });
          pushDrillSettings({ prefs: patch });
        }
        return h('div', { className: 'dsh-drill-settings' },
          h('div', { className: 'dsh-drill-settings-head' }, h(IconAsk), ' ', T('panel.title')),
          h('p', { className: 'dsh-drill-settings-desc' }, T('panel.settingsDesc')),
          h(PrefsRows, { t: T, prefs, onChange: update })
        );
      }
  return { DrillSettings };
}
