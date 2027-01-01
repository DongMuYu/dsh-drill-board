// Temml 0.14.1 (MIT, see Temml-LICENSE.txt).
import React from 'react';
import temml from 'temml';

const h = React.createElement;
// Consume code and escaped dollars first. A display environment can also
// arrive without outer delimiters in model output.
const token = /`{3}[\s\S]*?(?:`{3}|$)|`[^`\n]*`|\\\$|\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]|\\\(([\s\S]+?)\\\)|(?<!\$)\$(?!\$)((?:\\[^\n]|[^$\\\n])+?)\$(?!\d)|\\begin\{(align\*?|aligned|equation\*?|gather\*?|gathered|cases|[bpvBV]?matrix|array|split)\}[\s\S]*?\\end\{\5\}/g;

export function* formulaTokens(text) {
  for (const m of text.matchAll(token)) {
    const raw = m[0];
    const code = raw.startsWith('`') || raw === '\\$';
    const source = m[1] ?? m[2] ?? m[3] ?? m[4] ?? raw;
    if (m[4] && !source.trim()) continue;
    yield { raw, code, source, start: m.index, display: m[1] != null || m[2] != null || m[5] != null };
  }
}

export function formulaSource(tex) {
  let value = tex.trim();
  // A model may write one tag per row inside aligned. TeX normally
  // permits a single tag here. Preserve each label beside its own row.
  if ((value.match(/\\tag\*?\s*\{/g) || []).length > 1) {
    value = value.replace(/\\tag(\*?)\s*\{([^{}]+)\}/g, (_, star, label) =>
      '\\quad\\text{' + (star ? label : '(' + label + ')') + '}');
  }
  return value;
}

export function formulaOptions(display) {
  return {
    displayMode: display, throwOnError: true, trust: false, wrap: 'none', maxExpand: 1000,
    macros: { '\\Laplace': '\\mathcal{L}', '\\ohm': '\\Omega', '\\sgn': '\\operatorname{sgn}' },
  };
}

function ensureStyles() {
  if (document.getElementById('dsh-formula-style')) return;
  const style = document.createElement('style');
  style.id = 'dsh-formula-style';
  style.textContent = [
    '.dsh-formula{display:inline-block;max-width:100%;min-width:0;vertical-align:middle;overflow-x:auto;overflow-y:hidden;white-space:normal;padding:.28em 0;margin-block:-.14em;line-height:normal}',
    '.dsh-formula[data-math=block]{display:block;margin:.45em auto;text-align:center}',
    '.dsh-formula math{font:normal 1.06em "Cambria Math","STIX Two Math",math;letter-spacing:normal;text-transform:none;direction:ltr;width:max-content;margin-inline:auto}',
    '.dsh-formula .tml-right{text-align:-webkit-right}.dsh-formula .tml-left{text-align:-webkit-left}',
    '.dsh-formula .tml-jot>mtr>mtd{padding-block:.7ex}.dsh-formula .tml-small mtd{padding-block:.35ex}',
    '.dsh-formula[data-fallback]{white-space:pre-wrap;overflow-wrap:anywhere;font: .9em monospace}',
  ].join('\n');
  document.head.appendChild(style);
}

export function Formula({ source, display }) {
  const ref = React.useRef(null);
  React.useLayoutEffect(() => {
    ensureStyles();
    const host = ref.current;
    delete host.dataset.fallback;
    try {
      temml.render(formulaSource(source), host, formulaOptions(display));
    } catch {
      host.dataset.fallback = 'true';
      host.textContent = source;
    }
  }, [source, display]);
  return h('span', { ref, className: 'dsh-formula', 'data-math': display ? 'block' : 'inline', title: source });
}

export function formulaText(text, plain = value => value) {
  if (typeof text !== 'string' || !/[$\\]/.test(text)) return plain(text, 0);
  const nodes = [];
  let offset = 0;
  for (const part of formulaTokens(text)) {
    if (part.code) continue;
    if (part.start > offset) nodes.push(plain(text.slice(offset, part.start), offset));
    nodes.push(h(Formula, { key: 'math-' + part.start, source: part.source, display: part.display }));
    offset = part.start + part.raw.length;
  }
  if (!offset) return plain(text, 0);
  if (offset < text.length) nodes.push(plain(text.slice(offset), offset));
  return nodes;
}
