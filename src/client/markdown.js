import { React, h } from './shared.js';
import { CopyButton, IconImage } from './icons.js';
import { Formula, formulaTokens } from '../shared/formula.js';
import { parseHighlightMarkerAt } from './concept-markup.js';

    /* ------------------------------------------------------------------ *
     * Markdown: a small renderer producing React nodes.                 *
     * Blocks: headings, fenced code, blockquote, lists, tables, hr,      *
     * paragraphs, display math. Inline: code spans, emphasis, strike, links,   *
     * autolink, $…$ / \(…\) math. No HTML is ever injected, so model      *
     * output cannot carry markup.                                        *
     * ------------------------------------------------------------------ */

    export function safeHref(raw) {
      const href = typeof raw === 'string' ? raw.trim() : '';
      if (/^https?:\/\//i.test(href) || /^mailto:/i.test(href)) return href;
      return undefined;
    }

export function markdownLink(href, label, t, key) {
      const safe = safeHref(href);
      const text = typeof label === 'string' && label.trim() !== '' ? label : href;
      if (safe === undefined) return h('span', { key }, text);
      return h('a', { key, href: safe, target: '_blank', rel: 'noreferrer noopener' }, text);
    }

export function renderInline(source, t, keyPrefix) {
      const text = typeof source === 'string' ? source : '';
      const nodes = [];
      let buffer = '';
      let index = 0;
      let key = 0;
      function flush() {
        if (buffer !== '') {
          nodes.push(buffer);
          buffer = '';
        }
      }
      while (index < text.length) {
        const rest = text.slice(index);
        let match;
        const highlight = parseHighlightMarkerAt(text, index);
        if (highlight !== null) {
          flush();
          nodes.push(h('mark', {
            key: keyPrefix + '-hl' + key++,
            className: 'dsh-drill-hl dsh-drill-hl-' + highlight.level,
            ...(highlight.isConcept ? { 'data-concept': highlight.text } : {}),
          }, renderInline(highlight.text, t, keyPrefix + '-hl' + key)));
          index += highlight.length;
          continue;
        }
        match = /^`([^`\n]+)`/.exec(rest);
        if (match) {
          flush();
          nodes.push(h('code', { key: keyPrefix + '-c' + key++, className: 'dsh-drill-inline-code' }, match[1]));
          index += match[0].length;
          continue;
        }
        if (rest[0] === '$' || (rest[0] === '\\' && /^\\(?:[$[(]|begin\{)/.test(rest))) {
          const part = formulaTokens(rest).next().value;
          if (part?.start === 0) {
            if (part.code) buffer += '$';
            else {
              flush();
              nodes.push(h(Formula, { key: keyPrefix + '-m' + key++, source: part.source, display: part.display }));
            }
            index += part.raw.length;
            continue;
          }
        }
        match = /^!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/.exec(rest);
        if (match) {
          flush();
          nodes.push(h('span', { key: keyPrefix + '-i' + key++, className: 'dsh-drill-md-img' }, h(IconImage, { size: 12 }), ' ' + (match[1] || match[2])));
          index += match[0].length;
          continue;
        }
        match = /^\[([^\]]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/.exec(rest);
        if (match) {
          flush();
          nodes.push(markdownLink(match[2], match[1], t, keyPrefix + '-l' + key++));
          index += match[0].length;
          continue;
        }
        match = /^(\*\*|__)([\s\S]+?)\1/.exec(rest);
        if (match) {
          flush();
          nodes.push(h('strong', { key: keyPrefix + '-b' + key++ }, renderInline(match[2], t, keyPrefix + '-b' + key)));
          index += match[0].length;
          continue;
        }
        match = /^(\*|_)([^*_\n]+?)\1/.exec(rest);
        if (match) {
          flush();
          nodes.push(h('em', { key: keyPrefix + '-e' + key++ }, renderInline(match[2], t, keyPrefix + '-e' + key)));
          index += match[0].length;
          continue;
        }
        match = /^~~([\s\S]+?)~~/.exec(rest);
        if (match) {
          flush();
          nodes.push(h('del', { key: keyPrefix + '-d' + key++ }, renderInline(match[1], t, keyPrefix + '-d' + key)));
          index += match[0].length;
          continue;
        }
        match = /^(https?:\/\/[^\s<>"'）)]+)/.exec(rest);
        if (match) {
          flush();
          nodes.push(markdownLink(match[1], match[1], t, keyPrefix + '-u' + key++));
          index += match[0].length;
          continue;
        }
        buffer += rest[0];
        index += 1;
      }
      flush();
      return nodes;
    }

export function renderInlineLines(source, t, keyPrefix) {
      const lines = String(source === undefined || source === null ? '' : source).split('\n');
      const nodes = [];
      for (let index = 0; index < lines.length; index += 1) {
        if (index > 0) nodes.push(h('br', { key: keyPrefix + '-br' + index }));
        nodes.push.apply(nodes, renderInline(lines[index], t, keyPrefix + '-ln' + index));
      }
      return nodes;
    }

export function MarkdownCode(props) {
      const t = props.t;
      return h('div', { className: 'dsh-drill-code' },
        h('div', { className: 'dsh-drill-code-head' },
          h('span', { className: 'dsh-drill-code-lang' }, props.lang || 'code'),
          h(CopyButton, { t, text: props.text, className: 'dsh-drill-iconbtn', label: t('panel.copy'), iconOnly: true })
        ),
        h('pre', { className: 'dsh-drill-code-pre' }, h('code', null, props.text))
      );
    }

export function isTableSeparator(line) {
      return /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?\s*$/.test(line);
    }

export function splitTableRow(line) {
      let text = String(line).trim();
      if (text.startsWith('|')) text = text.slice(1);
      if (text.endsWith('|')) text = text.slice(0, -1);
      const spans = [...formulaTokens(text)];
      const cells = [];
      let start = 0, span = 0;
      for (let i = 0; i < text.length; i++) {
        if (spans[span]?.start === i) {
          i += spans[span++].raw.length - 1;
        } else if (text[i] === '|' && text[i - 1] !== '\\') {
          cells.push(text.slice(start, i).trim());
          start = i + 1;
        }
      }
      cells.push(text.slice(start).trim());
      return cells;
    }

export function isBlockStart(line) {
      const value = typeof line === 'string' ? line : '';
      if (/^\s*$/.test(value)) return true;
      if (/^\s{0,3}```/.test(value)) return true;
      if (/^\s*\$\$\s*$/.test(value)) return true;
      if (/^\s*\$\$.+?\$\$\s*$/.test(value)) return true;
      if (/^\s*\\\[/.test(value)) return true;
      if (/^\s{0,3}#{1,6}\s+/.test(value)) return true;
      if (/^\s{0,3}>/.test(value)) return true;
      if (/^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/.test(value)) return true;
      if (/^\s*([-*+]|\d+[.)])\s+/.test(value)) return true;
      return false;
    }

export function nextNonBlank(lines, start) {
      for (let index = start; index < lines.length; index += 1) {
        if (lines[index].trim() !== '') return index;
      }
      return -1;
    }

export function parseMarkdownList(lines, start, t, blockId) {
      const firstMatch = /^(\s*)([-*+]|\d+[.)])\s+/.exec(lines[start]);
      if (!firstMatch) return null;
      const baseIndent = firstMatch[1].length;
      const ordered = /\d/.test(firstMatch[2]);
      const items = [];
      let index = start;
      const siblingPattern = ordered ? '\\d+[.)]' : '[-*+]';
      while (index < lines.length) {
        const line = lines[index];
        if (line.trim() === '') {
          const probe = nextNonBlank(lines, index + 1);
          if (probe === -1) {
            index = lines.length;
            break;
          }
          const probeMatch = new RegExp('^(\\s*)(' + siblingPattern + ')\\s+').exec(lines[probe]);
          if (probeMatch && probeMatch[1].length === baseIndent) {
            index = probe;
            continue;
          }
          break;
        }
        const itemMatch = new RegExp('^(\\s*)(' + siblingPattern + ')\\s+(.*)$').exec(line);
        if (!itemMatch) break;
        if (itemMatch[1].length !== baseIndent) break;
        const contentLines = [itemMatch[3]];
        index += 1;
        while (index < lines.length) {
          const subLine = lines[index];
          if (subLine.trim() === '') {
            const probe = nextNonBlank(lines, index + 1);
            if (probe === -1) break;
            const probeIndent = /^(\s*)/.exec(lines[probe])[1].length;
            if (probeIndent > baseIndent) {
              contentLines.push('');
              index += 1;
              continue;
            }
            break;
          }
          const subIndent = /^(\s*)/.exec(subLine)[1].length;
          const isSibling = new RegExp('^\\s*(' + siblingPattern + ')\\s+').test(subLine) && subIndent === baseIndent;
          if (isSibling) break;
          if (subIndent > baseIndent) {
            contentLines.push(subLine.slice(Math.min(subIndent, baseIndent + 2)));
            index += 1;
            continue;
          }
          contentLines.push(subLine);
          index += 1;
        }
        let nestedIndex = -1;
        for (let sample = 0; sample < contentLines.length; sample += 1) {
          if (/^\s*([-*+]|\d+[.)])\s+/.test(contentLines[sample])) {
            nestedIndex = sample;
            break;
          }
        }
        const textPart = nestedIndex === -1 ? contentLines.join('\n') : contentLines.slice(0, nestedIndex).join('\n');
        const nestedPart = nestedIndex === -1 ? null : contentLines.slice(nestedIndex);
        const itemKey = blockId + '-li' + items.length;
        const children = [];
        if (textPart.trim() !== '') children.push(h('span', { key: itemKey + '-t' }, renderInlineLines(textPart.trim(), t, itemKey + 't')));
        if (nestedPart !== null) children.push(h(React.Fragment, { key: itemKey + '-n' }, renderMarkdown(nestedPart.join('\n'), t)));
        items.push(h('li', { key: itemKey }, children.length > 0 ? children : null));
      }
      const tag = ordered ? 'ol' : 'ul';
      return [h(tag, { key: 'list-' + blockId, className: 'dsh-drill-md-list' }, items), index];
    }

export function renderMarkdown(source, t) {
      const text = typeof source === 'string' ? source : '';
      if (text.trim() === '') return [];
      const lines = text.replace(/\r\n?/g, '\n').split('\n');
      const blocks = [];
      let index = 0;
      let id = 0;
      while (index < lines.length) {
        const line = lines[index];
        if (line.trim() === '') {
          index += 1;
          continue;
        }
        const fence = /^(\s{0,3})```([A-Za-z0-9_+#.\-]*)\s*$/.exec(line);
        if (fence) {
          const indent = fence[1].length;
          const lang = fence[2];
          const body = [];
          index += 1;
          while (index < lines.length) {
            if (new RegExp('^\\s{0,' + (indent + 3) + '}```\\s*$').test(lines[index])) {
              index += 1;
              break;
            }
            body.push(lines[index]);
            index += 1;
          }
          if (lang.toLowerCase() === 'math') {
            blocks.push(h(Formula, { key: 'b' + id++, source: body.join('\n'), display: true }));
          } else {
            blocks.push(h(MarkdownCode, { key: 'b' + id++, lang, text: body.join('\n'), t }));
          }
          continue;
        }
        const math = /^(?:\$\$|\\\[|\\begin\{)/.test(line.trim()) ? formulaTokens(line.trim()).next().value : null;
        if (math?.display && math.raw === line.trim()) {
          blocks.push(h(Formula, { key: 'b' + id++, source: math.source, display: true }));
          index += 1;
          continue;
        }
        const heading = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
        if (heading) {
          const level = Math.min(6, heading[1].length + 1);
          blocks.push(h('h' + level, { key: 'b' + id++, className: 'dsh-drill-md-h' }, renderInline(heading[2], t, 'h' + id)));
          index += 1;
          continue;
        }
        if (/^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/.test(line)) {
          blocks.push(h('hr', { key: 'b' + id++ }));
          index += 1;
          continue;
        }
        if (/^\s{0,3}>/.test(line)) {
          const inner = [];
          while (index < lines.length && /^\s{0,3}>/.test(lines[index])) {
            inner.push(lines[index].replace(/^\s{0,3}>\s?/, ''));
            index += 1;
          }
          blocks.push(h('blockquote', { key: 'b' + id++ }, renderMarkdown(inner.join('\n'), t)));
          continue;
        }
        if (line.indexOf('|') !== -1 && index + 1 < lines.length && isTableSeparator(lines[index + 1])) {
          const header = splitTableRow(line);
          const alignCells = splitTableRow(lines[index + 1]);
          const aligns = alignCells.map((cell) => {
            const left = cell.startsWith(':');
            const right = cell.endsWith(':');
            if (left && right) return 'center';
            if (right) return 'right';
            return 'left';
          });
          index += 2;
          const rows = [];
          while (index < lines.length && lines[index].trim() !== '' && lines[index].indexOf('|') !== -1) {
            rows.push(splitTableRow(lines[index]));
            index += 1;
          }
          const tableId = 'b' + id++;
          blocks.push(h('div', { key: tableId, className: 'dsh-drill-md-tablewrap' },
            h('table', { className: 'dsh-drill-md-table' },
              h('thead', null, h('tr', null, header.map((cell, cellIndex) => h('th', { key: tableId + '-th' + cellIndex, style: { textAlign: aligns[cellIndex] || 'left' } }, renderInline(cell, t, tableId + 'th' + cellIndex))))),
              h('tbody', null, rows.map((row, rowIndex) => h('tr', { key: tableId + '-tr' + rowIndex }, header.map((_, cellIndex) => h('td', { key: tableId + '-td' + rowIndex + '-' + cellIndex, style: { textAlign: aligns[cellIndex] || 'left' } }, renderInline(row[cellIndex] || '', t, tableId + 'td' + rowIndex + cellIndex))))))
            )
          ));
          continue;
        }
        const listMatch = /^(\s*)([-*+]|\d+[.)])\s+/.exec(line);
        if (listMatch) {
          const parsed = parseMarkdownList(lines, index, t, 'b' + id++);
          if (parsed !== null) {
            blocks.push(parsed[0]);
            index = parsed[1];
            continue;
          }
        }
        const paragraph = [line];
        index += 1;
        while (index < lines.length && lines[index].trim() !== '' && !isBlockStart(lines[index])) {
          paragraph.push(lines[index]);
          index += 1;
        }
        blocks.push(h('p', { key: 'b' + id++ }, renderInlineLines(paragraph.join('\n'), t, 'p' + id)));
      }
      return blocks;
    }

export function normalizeAnswerText(text) {
      const source = String(text === undefined || text === null ? '' : text);
      // Markdown is line-oriented. Keep a complete multi-line equation in one
      // token, including when it follows a list item or has trailing prose.
      let out = '', pos = 0;
      for (const part of formulaTokens(source)) {
        if (part.code || !part.raw.includes('\n')) continue;
        out += source.slice(pos, part.start) + part.raw.replace(/(?<!\\)%[^\n]*\n/g, ' ').replace(/\r?\n/g, ' ');
        pos = part.start + part.raw.length;
      }
      return out + source.slice(pos);
    }

export function sanitizeAnswerText(raw) {
      let text = String(raw === undefined || raw === null ? '' : raw);
      // Remove citation artifacts only outside equations and code.
      let clean = '', start = 0;
      const stripRefs = value => value.replace(/\[[^\]\n]{1,80}\]\[\d+\]/g, '');
      for (const part of formulaTokens(text)) {
        clean += stripRefs(text.slice(start, part.start)) + part.raw;
        start = part.start + part.raw.length;
      }
      text = clean + stripRefs(text.slice(start));
      text = text.replace(/\[(?:bold|italic|Qwen|LLaMA|Ollama)[^\]\n]{0,80}\]/gi, '');
      text = text.replace(/`?\[bold\]`?/gi, '');
      const lines = text.split('\n');
      const filtered = lines.filter((line) => {
        const value = line.trim();
        if (value === '') return true;
        if (/^(思维链|推理过程|思考过程|用户问题|根据您提供的上下文|根据你提供的上下文)/.test(value)) return false;
        if (/(用户问题本身|我将结合|基于以上逻辑|最稳妥且符合规范的做法|自问自答)/.test(value)) return false;
        return true;
      });
      text = filtered.join('\n');
      return text.replace(/\n{3,}/g, '\n\n').trim();
    }

export function Markdown(props) {
      const t = props.t;
      const nodes = React.useMemo(() => renderMarkdown(normalizeAnswerText(props.text), t), [props.text, t]);
      return h('div', { className: props.className ? 'dsh-drill-md ' + props.className : 'dsh-drill-md' }, nodes);
    }
