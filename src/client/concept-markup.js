import { conceptKey } from './concept-study.js';
/**
 * Inline attention-highlight and concept markup shared by the Markdown
 * renderer and the concept branch extractor.
 *
 * Syntax:
 *   {{1|text}}     core point (strongest)
 *   {{2|text}}     important supporting point
 *   {{3|text}}     note / reminder (lightest)
 *   {{概念|术语}}   a highlighted term that may become a follow-up concept
 *
 * Highlight content may contain nested markers such as
 * `{{2|多层 {{概念|复合函数}} 的求导}}` and LaTeX braces such as
 * `\frac{dy}{dx}`. Matching therefore walks paired `{{`/`}}` markers while
 * tracking ordinary single-brace depth, instead of using a flat regex.
 * Keep this file free of React/DOM imports so Node tests can exercise it.
 */

const PREFIX_AT = /^\{\{\s*(概念|concept|c|1|2|3)\s*\|/i;
const CONCEPT_GLOBAL = /\{\{\s*(概念|concept|c)\s*\|([^{}\n|]+?)\}\}/gi;

function isConceptKind(kind) {
  return kind === '概念' || kind === 'concept' || kind === 'c';
}

function markerLevel(kind) {
  if (kind === '1') return 'strong';
  if (kind === '2') return 'medium';
  return 'light';
}

function cleanConceptText(value) {
  return String(value === undefined || value === null ? '' : value)
    .trim()
    .replace(/^[*_`]+|[*_`]+$/g, '')
    .trim();
}

function prefixAt(text, index) {
  const source = String(text === undefined || text === null ? '' : text);
  const match = PREFIX_AT.exec(source.slice(index));
  if (!match) return null;
  const kindRaw = match[1];
  const kind = kindRaw.toLowerCase();
  return {
    kindRaw,
    kind,
    isConcept: isConceptKind(kindRaw) || isConceptKind(kind),
    contentStart: index + match[0].length,
    prefixLength: match[0].length,
  };
}

/**
 * Find the closing `}}` for a marker whose content starts at `start`.
 * Ordinary single `{`/`}` characters (LaTeX) are counted as brace depth so
 * `\frac{\frac{a}{b}}{c}` cannot terminate the marker early. A nested marker
 * (`{{概念|...}}`, `{{1|...}}`, ...) is skipped as one unit.
 */
function findMarkerEnd(text, start) {
  const source = String(text === undefined || text === null ? '' : text);
  let braceDepth = 0;
  let index = start;
  while (index < source.length) {
    const char = source[index];
    if (char === '\n') return -1;
    if (char === '{') {
      if (braceDepth === 0 && source[index + 1] === '{') {
        const nested = prefixAt(source, index);
        if (nested !== null) {
          const nestedEnd = findMarkerEnd(source, nested.contentStart);
          if (nestedEnd < 0) return -1;
          index = nestedEnd + 2;
          continue;
        }
      }
      braceDepth += 1;
      index += 1;
      continue;
    }
    if (char === '}') {
      if (braceDepth > 0) {
        braceDepth -= 1;
        index += 1;
        continue;
      }
      if (source[index + 1] === '}') return index;
      index += 1;
      continue;
    }
    index += 1;
  }
  return -1;
}

/** Parse one marker at an exact string offset; used by the inline Markdown loop. */
export function parseHighlightMarkerAt(text, index = 0) {
  const source = String(text === undefined || text === null ? '' : text);
  const prefix = prefixAt(source, index);
  if (prefix === null) return null;
  const end = findMarkerEnd(source, prefix.contentStart);
  if (end < 0) return null;
  const raw = source.slice(prefix.contentStart, end).trim();
  const displayText = prefix.isConcept ? cleanConceptText(raw) : raw;
  if (displayText === '') return null;
  return {
    isConcept: prefix.isConcept,
    level: prefix.isConcept ? 'concept' : markerLevel(prefix.kind),
    text: displayText,
    length: end + 2 - index,
  };
}

function withoutCode(text) {
  return String(text === undefined || text === null ? '' : text)
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`[^`\n]*`/g, ' ');
}

/**
 * Return concept markers in first-occurrence order, ignoring markers inside
 * code. Only `{{概念|...}}` (and explicit English aliases) count as branches;
 * `{{1|...}}` etc. are display-only attention highlights. Nested concept
 * markers inside highlight markers are found because this scans the raw line.
 */
export function extractConceptMarkers(text) {
  const source = withoutCode(text);
  const names = [];
  const seen = new Set();
  CONCEPT_GLOBAL.lastIndex = 0;
  let match;
  while ((match = CONCEPT_GLOBAL.exec(source)) !== null) {
    const kind = match[1];
    if (!isConceptKind(kind) && !isConceptKind(kind.toLowerCase())) continue;
    const name = cleanConceptText(match[2]);
    if (name === '') continue;
    const key = conceptKey(name);
    if (seen.has(key)) continue;
    seen.add(key);
    names.push(name);
  }
  return names;
}

/** Strip markup for titles, citation memory, plain-text previews and matching. */
export function stripHighlightMarkers(text) {
  const source = String(text === undefined || text === null ? '' : text);
  let output = '';
  let index = 0;
  while (index < source.length) {
    const prefix = prefixAt(source, index);
    if (prefix !== null) {
      const end = findMarkerEnd(source, prefix.contentStart);
      if (end >= 0) {
        const raw = source.slice(prefix.contentStart, end);
        const inner = prefix.isConcept ? cleanConceptText(raw) : raw;
        output += stripHighlightMarkers(inner);
        index = end + 2;
        continue;
      }
    }
    output += source[index];
    index += 1;
  }
  return output;
}

export function restrictConceptMarkers(text, selected) {
  return text.replace(/```[\s\S]*?```|`[^`\n]*`|\{\{\s*(?:概念|concept|c)\s*\|([^{}\n|]+?)\}\}/gi,
    (full, term) => !term || selected.has(conceptKey(cleanConceptText(term))) ? full : term);
}
