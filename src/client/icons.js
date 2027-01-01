import { React, h } from './shared.js';

    /* One stroke icon family: 16px grid, 1.5px round strokes, currentColor. */
    export function Svg(props) {
      return h('svg', {
        className: 'dsh-drill-icon' + (props.className ? ' ' + props.className : ''),
        width: props.size || 14,
        height: props.size || 14,
        viewBox: '0 0 16 16',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.5,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': 'true',
        focusable: 'false',
      }, props.children);
    }

export function IconAsk(props) {
      return h(Svg, props,
        h('path', { d: 'M3.3 3.1h9.4c.5 0 .9.4.9.9v5.4c0 .5-.4.9-.9.9H7.4l-2.8 2.4v-2.4H3.3c-.5 0-.9-.4-.9-.9V4c0-.5.4-.9.9-.9z' }),
        h('path', { d: 'M5.7 5.9h4.6M5.7 8.1h2.9' })
      );
    }

export function IconSliders(props) {
      return h(Svg, props,
        h('path', { d: 'M2.4 4.6h4.1M10 4.6h3.6M2.4 11.4h2M7.7 11.4h5.9' }),
        h('circle', { cx: 8.3, cy: 4.6, r: 1.3 }),
        h('circle', { cx: 6, cy: 11.4, r: 1.3 })
      );
    }

export function IconLock(props) {
      return h(Svg, props,
        h('rect', { x: 3.3, y: 6.8, width: 9.4, height: 6.2, rx: 1.2 }),
        h('path', { d: 'M5.6 6.8V5.3a2.4 2.4 0 014.8 0v1.5' })
      );
    }

export function IconUnlock(props) {
      return h(Svg, props,
        h('rect', { x: 3.3, y: 6.8, width: 9.4, height: 6.2, rx: 1.2 }),
        h('path', { d: 'M5.6 6.8V5.3a2.4 2.4 0 014.6-.9' })
      );
    }

export function IconClose(props) {
      return h(Svg, props, h('path', { d: 'M4.2 4.2l7.6 7.6M11.8 4.2l-7.6 7.6' }));
    }

export function IconDockLeft(props) {
      return h(Svg, props,
        h('rect', { x: 2.5, y: 3.2, width: 11, height: 9.6, rx: 1.4 }),
        h('path', { d: 'M6.2 3.2v9.6' })
      );
    }

export function IconDockRight(props) {
      return h(Svg, props,
        h('rect', { x: 2.5, y: 3.2, width: 11, height: 9.6, rx: 1.4 }),
        h('path', { d: 'M9.8 3.2v9.6' })
      );
    }

export function IconFloat(props) {
      return h(Svg, props,
        h('rect', { x: 3.2, y: 3.2, width: 9.6, height: 9.6, rx: 1.4, strokeDasharray: '2.2 1.8' })
      );
    }

export function IconCopy(props) {
      return h(Svg, props,
        h('rect', { x: 5.7, y: 5.7, width: 7, height: 7, rx: 1.2 }),
        h('path', { d: 'M10.2 5.7V4.5c0-.7-.5-1.2-1.2-1.2H4.5c-.7 0-1.2.5-1.2 1.2v4.5c0 .7.5 1.2 1.2 1.2h1.2' })
      );
    }

export function IconCheck(props) {
      return h(Svg, props, h('path', { d: 'M3.4 8.4l3 3 6.2-6.2' }));
    }

export function IconStop(props) {
      return h(Svg, props, h('rect', { x: 4.4, y: 4.4, width: 7.2, height: 7.2, rx: 1.2, fill: 'currentColor', stroke: 'none' }));
    }

export function IconRetry(props) {
      return h(Svg, props,
        h('path', { d: 'M12.6 8a4.6 4.6 0 11-1.3-3.2' }),
        h('path', { d: 'M12.9 2.9v2.6h-2.6' })
      );
    }

export function IconChevronDown(props) {
      return h(Svg, props, h('path', { d: 'M5.2 6.3L8 9.1l2.8-2.8' }));
    }

export function IconChevronUp(props) {
      return h(Svg, props, h('path', { d: 'M5.2 9.7L8 6.9l2.8 2.8' }));
    }

export function IconBack(props) {
      return h(Svg, props,
        h('path', { d: 'M9.7 3.5L5.1 8l4.6 4.5' }),
        h('path', { d: 'M5.4 8h8.1' })
      );
    }

export function IconImage(props) {
      return h(Svg, props,
        h('rect', { x: 2.6, y: 3.2, width: 10.8, height: 9.6, rx: 1.4 }),
        h('circle', { cx: 6, cy: 6.4, r: 1.1 }),
        h('path', { d: 'M3.4 11.6l3-3 2.2 2.2 1.8-1.8 2.2 2.2' })
      );
    }

export function IconLabel(props) {
      return h('span', { className: 'dsh-drill-icon-label' }, props.children);
    }

export async function copyText(text) {
      const value = typeof text === 'string' ? text : String(text === undefined || text === null ? '' : text);
      try {
        if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
          await navigator.clipboard.writeText(value);
          return true;
        }
      } catch (error) {
        /* fall through to the selection fallback */
      }
      try {
        const area = document.createElement('textarea');
        area.value = value;
        area.setAttribute('readonly', 'readonly');
        area.style.position = 'fixed';
        area.style.top = '-1000px';
        area.style.opacity = '0';
        document.body.appendChild(area);
        area.select();
        const ok = typeof document.execCommand === 'function' ? document.execCommand('copy') : false;
        area.remove();
        return ok === true;
      } catch (error) {
        return false;
      }
    }

export function CopyButton(props) {
      const [copied, setCopied] = React.useState(false);
      React.useEffect(() => {
        if (!copied) return undefined;
        const timer = setTimeout(() => setCopied(false), 1400);
        return () => clearTimeout(timer);
      }, [copied]);
      const t = props.t;
      const label = copied ? t('panel.copied') : (props.label || t('panel.copy'));
      const icon = copied ? h(IconCheck) : h(IconCopy);
      const children = props.iconOnly === true
        ? icon
        : h(IconLabel, null, icon, h('span', { key: 'label' }, ' ' + label));
      return h('button', {
        type: 'button',
        className: props.className || 'dsh-drill-iconbtn',
        title: label,
        'aria-label': label,
        onClick: async (event) => {
          if (event) {
            event.preventDefault();
            event.stopPropagation();
          }
          const ok = await copyText(props.text);
          if (ok) setCopied(true);
        },
      }, children);
    }
