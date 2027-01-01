// Keep the visible quote unchanged for citation jumps. The existing term
// field travels with a draft, including when the board is detached.
export function selectedFormula(range) {
  const node = range.commonAncestorContainer;
  const element = node.nodeType === 1 ? node : node.parentElement;
  const host = element?.closest('.dsh-formula, .katex');
  if (!host) return '';
  const source = host.matches('.katex')
    ? host.querySelector('annotation[encoding="application/x-tex"]')?.textContent
    : host.getAttribute('title');
  const tex = source?.trim().replace(/\s+/g, ' ');
  if (!tex) return '';
  if (tex.length <= 238) return '$' + tex + '$';
  // A long derivation need not displace the selected symbol from the quote.
  const selected = range.toString().normalize('NFKC').replace(/\s+/g, '');
  if (!selected) return '';
  const local = [...tex.matchAll(/(?:\\[A-Za-z]+|[a-zA-Z])(?:[_^](?:\{[^{}]+\}|[a-zA-Z0-9]))+/g)]
    .find(match => match[0].replace(/[{}_^]/g, '').includes(selected));
  return local && local[0].length <= 238 ? '$' + local[0] + '$' : '';
}

export function symbolContext(term, quote, question) {
  if (/^\$[\s\S]+\$$/.test(term || '')) {
    return '【所选符号的原始公式】' + term + '\n选中的可见文字是「' + quote + '」。以原式为准，保留下标、上标和分数结构。问到符号时，先说明它属于哪个量、字母的含义，缩写给出原文和中文。';
  }
  if (/下标|上标|角标/.test(question)) {
    return '请区分上下标和连乘。若选段只有字母、缺少所属的量，请说明可能的含义并请用户确认完整公式，不要假定选段丢失了幂次。';
  }
  return '';
}
