/**
 * Persistence-status banner.
 *
 * The store records a `persist` issue whenever a save was trimmed to the byte
 * budget, hit localStorage quota, conflicted irrecoverably, or was rejected by
 * the Host (413). This overlay makes the failure explicit and offers a JSON
 * export so nothing is lost silently.
 */
import { React, h } from './shared.js';
import { useRevision } from './diagnostics.js';
import { store } from './state.js';

const COLORS = {
  warn: { background: 'rgba(120, 85, 20, 0.96)', border: '#d9a441' },
  error: { background: 'rgba(120, 36, 36, 0.96)', border: '#e06c6c' },
};

function downloadJson() {
  try {
    const sessionId = store.ui().activeSessionId;
    const state = sessionId === null || sessionId === undefined ? null : store.session(sessionId);
    const payload = {
      exportedAt: new Date().toISOString(),
      sessionId: sessionId === null || sessionId === undefined ? null : String(sessionId),
      state,
    };
    const text = JSON.stringify(payload, null, 2);
    const blob = new Blob([text], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'drill-board-' + (sessionId === null || sessionId === undefined ? 'state' : String(sessionId)) + '.json';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    return true;
  } catch (error) {
    return false;
  }
}

export function PersistBanner() {
  useRevision();
  const issue = store.ui().persist;
  if (issue === null || issue === undefined) return null;
  const colors = COLORS[issue.level] || COLORS.error;
  return h('div', {
    'data-drill': 'persist-banner',
    role: 'status',
    style: {
      position: 'fixed',
      zIndex: 90,
      left: '50%',
      bottom: '18px',
      transform: 'translateX(-50%)',
      maxWidth: '720px',
      width: 'calc(100vw - 40px)',
      boxSizing: 'border-box',
      display: 'flex',
      alignItems: 'flex-start',
      gap: '10px',
      padding: '10px 12px',
      borderRadius: '10px',
      border: '1px solid ' + colors.border,
      background: colors.background,
      color: '#fff',
      fontSize: '0.82em',
      lineHeight: '1.5',
      boxShadow: '0 8px 24px rgba(0,0,0,0.35)',
    },
  },
    h('div', { style: { flex: '1 1 auto', minWidth: 0 } },
      h('div', { style: { fontWeight: 600, marginBottom: '2px' } }, '追问板没有完整保存'),
      h('div', { style: { opacity: 0.92 } }, String(issue.message || '保存失败')),
      issue.bytes ? h('div', { style: { opacity: 0.75, marginTop: '2px' } },
        '当前 ' + Math.round(issue.bytes / 1024) + ' KB'
        + (issue.limit ? ' / 上限 ' + Math.round(issue.limit / 1024) + ' KB' : '')) : null
    ),
    h('button', {
      type: 'button',
      style: { flex: '0 0 auto', padding: '4px 8px', borderRadius: '6px', border: '1px solid rgba(255,255,255,0.5)', background: 'transparent', color: '#fff', cursor: 'pointer' },
      onClick: () => downloadJson(),
    }, '导出 JSON'),
    h('button', {
      type: 'button',
      title: '关闭提示',
      style: { flex: '0 0 auto', padding: '4px 8px', borderRadius: '6px', border: '1px solid rgba(255,255,255,0.5)', background: 'transparent', color: '#fff', cursor: 'pointer' },
      onClick: () => store.clearPersist(),
    }, '关闭')
  );
}
