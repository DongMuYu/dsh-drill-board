import { React, h } from './shared.js';

    /* ------------------------------------------------------------------ *
     * LaTeX -> MathML. Chromium renders MathML natively, so this keeps    *
     * formulas lightweight (no KaTeX bundle/fonts). Covers the subset     *
     * chat answers usually contain: scripts, fractions, roots, Greek,     *
     * operators, \left…\right, matrices, accents. Unknown commands fall   *
     * back to plain text instead of breaking the whole message.           *
     * ------------------------------------------------------------------ */

    export const MATH_SYMBOLS = {
      alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε', varepsilon: 'ε', zeta: 'ζ', eta: 'η',
      theta: 'θ', vartheta: 'ϑ', iota: 'ι', kappa: 'κ', lambda: 'λ', mu: 'μ', nu: 'ν', xi: 'ξ', pi: 'π',
      rho: 'ρ', sigma: 'σ', tau: 'τ', upsilon: 'υ', phi: 'φ', varphi: 'ϕ', chi: 'χ', psi: 'ψ', omega: 'ω',
      Gamma: 'Γ', Delta: 'Δ', Theta: 'Θ', Lambda: 'Λ', Xi: 'Ξ', Pi: 'Π', Sigma: 'Σ', Upsilon: 'Υ', Phi: 'Φ', Psi: 'Ψ', Omega: 'Ω',
      pm: '±', mp: '∓', times: '×', div: '÷', cdot: '⋅', ast: '∗', star: '⋆', circ: '∘', bullet: '∙',
      le: '≤', leq: '≤', ge: '≥', geq: '≥', ne: '≠', neq: '≠', approx: '≈', equiv: '≡', sim: '∼', simeq: '≃',
      propto: '∝', ll: '≪', gg: '≫', infty: '∞', partial: '∂', nabla: '∇', sum: '∑', prod: '∏', int: '∫',
      iint: '∬', oint: '∮', rightarrow: '→', to: '→', leftarrow: '←', leftrightarrow: '↔', Rightarrow: '⇒',
      Leftarrow: '⇐', Leftrightarrow: '⇔', mapsto: '↦', implies: '⟹', iff: '⟺', in: '∈', notin: '∉', ni: '∋',
      subset: '⊂', subseteq: '⊆', supset: '⊃', supseteq: '⊇', cup: '∪', cap: '∩', setminus: '∖',
      emptyset: '∅', varnothing: '∅', forall: '∀', exists: '∃', neg: '¬', land: '∧', lor: '∨',
      oplus: '⊕', ominus: '⊖', otimes: '⊗', odot: '⊙', cdots: '⋯', ldots: '…', dots: '…', vdots: '⋮', ddots: '⋱',
      angle: '∠', triangle: '△', square: '□', degree: '°', prime: '′', top: '⊤', bot: '⊥',
      leqslant: '≤', geqslant: '≥', nleq: '≰', ngeq: '≱', leqq: '≦', geqq: '≧',
      mid: '|', nmid: '∤', parallel: '∥', perp: '⊥', ell: 'ℓ', hbar: 'ℏ',
      Re: 'ℜ', Im: 'ℑ', aleph: 'ℵ', wp: '℘', therefore: '∴', because: '∵',
      longrightarrow: '⟶', Longrightarrow: '⟹', longleftarrow: '⟵', Longleftrightarrow: '⟺',
      checkmark: '✓', dagger: '†', ddagger: '‡', triangleq: '≜', sqsubseteq: '⊑', sqsupseteq: '⊒',
      lbrace: '{', rbrace: '}', langle: '⟨', rangle: '⟩', lfloor: '⌊', rfloor: '⌋', lceil: '⌈', rceil: '⌉',
      lvert: '|', rvert: '|', vert: '|', lVert: '‖', rVert: '‖',
    };

export const MATH_FUNCTIONS = new Set([
      'sin', 'cos', 'tan', 'cot', 'sec', 'csc', 'arcsin', 'arccos', 'arctan', 'sinh', 'cosh', 'tanh',
      'log', 'ln', 'lg', 'exp', 'max', 'min', 'sup', 'inf', 'det', 'gcd', 'lim', 'limsup', 'liminf',
      'deg', 'dim', 'ker', 'hom', 'Pr',
    ]);

export const MATH_OPERATOR_NAMES = new Set([
      'pm', 'mp', 'times', 'div', 'cdot', 'ast', 'star', 'circ', 'bullet',
      'le', 'leq', 'leqslant', 'ge', 'geq', 'geqslant', 'ne', 'neq', 'nleq', 'ngeq', 'leqq', 'geqq',
      'approx', 'equiv', 'sim', 'simeq', 'propto', 'll', 'gg', 'infty', 'partial', 'nabla',
      'sum', 'prod', 'int', 'iint', 'oint', 'rightarrow', 'to', 'leftarrow', 'leftrightarrow',
      'Rightarrow', 'Leftarrow', 'Leftrightarrow', 'longrightarrow', 'Longrightarrow', 'longleftarrow', 'Longleftrightarrow',
      'mapsto', 'implies', 'iff', 'in', 'notin', 'ni', 'subset', 'subseteq', 'supset', 'supseteq',
      'cup', 'cap', 'setminus', 'emptyset', 'varnothing', 'forall', 'exists', 'neg', 'land', 'lor',
      'oplus', 'ominus', 'otimes', 'odot', 'cdots', 'ldots', 'dots', 'vdots', 'ddots', 'angle', 'triangle', 'square',
      'degree', 'prime', 'lvert', 'rvert', 'vert', 'lVert', 'rVert', 'lbrace', 'rbrace',
      'langle', 'rangle', 'lfloor', 'rfloor', 'lceil', 'rceil', 'mid', 'nmid', 'parallel', 'perp',
      'therefore', 'because', 'checkmark', 'dagger', 'ddagger', 'triangleq', 'sqsubseteq', 'sqsupseteq',
    ]);

export const MATH_ACCENTS = {
      hat: '^', widehat: '^', bar: '‾', overline: '‾', vec: '→', dot: '˙', ddot: '¨', tilde: '~', widetilde: '~',
    };

export const MATH_SET_LETTERS = { R: 'ℝ', N: 'ℕ', Z: 'ℤ', Q: 'ℚ', C: 'ℂ', P: 'ℙ' };

export function mathTextOf(node) {
      if (node === null || node === undefined || node === false) return '';
      if (typeof node === 'string' || typeof node === 'number') return String(node);
      if (Array.isArray(node)) return node.map(mathTextOf).join('');
      if (typeof node === 'object') return mathTextOf(node.props ? node.props.children : '');
      return '';
    }

export function mathWithKeys(list) {
      return list.map((node, index) => (node && typeof node === 'object' && node.props !== undefined
        ? React.cloneElement(node, { key: 'm' + index })
        : node));
    }

export function parseMath(source) {
      const src = String(source === undefined || source === null ? '' : source);
      let index = 0;
      function eof() { return index >= src.length; }
      function peek() { return src[index]; }
      function startsWith(text) { return src.startsWith(text, index); }
      function skipSpaces() { while (!eof() && /\s/.test(peek())) index += 1; }
      function el(tag, attrs, children) {
        const props = Object.assign({}, attrs || {});
        if (children === undefined) return h(tag, props);
        if (Array.isArray(children)) return h(tag, props, mathWithKeys(children));
        return h(tag, props, children);
      }
      function readCommandName() {
        index += 1;
        if (eof()) return '';
        if (/[A-Za-z]/.test(peek())) {
          let name = '';
          while (!eof() && /[A-Za-z]/.test(peek())) { name += peek(); index += 1; }
          return name;
        }
        const name = peek();
        index += 1;
        return name;
      }
      function readRawGroup() {
        skipSpaces();
        if (peek() !== '{') return '';
        index += 1;
        let depth = 1;
        let out = '';
        while (!eof()) {
          const ch = peek();
          index += 1;
          if (ch === '{') depth += 1;
          else if (ch === '}') {
            depth -= 1;
            if (depth === 0) break;
          }
          out += ch;
        }
        return out;
      }
      function readDelimiter() {
        skipSpaces();
        if (eof()) return '';
        if (peek() === '\\') {
          const name = readCommandName();
          if (name === '{') return '{';
          if (name === '}') return '}';
          if (name === '|') return '‖';
          if (MATH_SYMBOLS[name] !== undefined) return MATH_SYMBOLS[name];
          return name;
        }
        const ch = peek();
        index += 1;
        if (ch === '.') return '';
        return ch;
      }

      function parseAtom() {
        skipSpaces();
        if (eof()) return el('mtext', null, '');
        const ch = peek();
        if (ch === '{') {
          index += 1;
          const row = parseRow({ brace: true });
          if (peek() === '}') index += 1;
          return row;
        }
        if (ch === '\\') return parseCommand();
        if (ch === '^' || ch === '_') { index += 1; return parseAtom(); }
        index += 1;
        if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(String(peek() || '')))) {
          let num = ch;
          while (!eof() && /[0-9.]/.test(peek())) { num += peek(); index += 1; }
          return el('mn', null, num);
        }
        if (/[A-Za-z]/.test(ch)) return el('mi', null, ch);
        if (ch === '&') return el('mspace', { width: '0.5em' });
        return el('mo', null, ch);
      }

      function applyScripts(base) {
        let sup = null;
        let sub = null;
        for (;;) {
          skipSpaces();
          if (eof()) break;
          if (peek() === '^') { index += 1; sup = parseAtom(); continue; }
          if (peek() === '_') { index += 1; sub = parseAtom(); continue; }
          break;
        }
        if (sup !== null && sub !== null) return el('msubsup', null, [base, sub, sup]);
        if (sup !== null) return el('msup', null, [base, sup]);
        if (sub !== null) return el('msub', null, [base, sub]);
        return base;
      }

      function parseRow(stop) {
        const out = [];
        for (;;) {
          skipSpaces();
          if (eof()) break;
          if (stop && stop.brace && peek() === '}') break;
          if (stop && stop.bracket && peek() === ']') break;
          if (stop && stop.right && startsWith('\\right')) break;
          if (stop && stop.env && startsWith('\\end{' + stop.env + '}')) break;
          if (peek() === '^' || peek() === '_') { index += 1; continue; }
          const atom = parseAtom();
          out.push(applyScripts(atom));
        }
        if (out.length === 1) return out[0];
        return el('mrow', null, out);
      }

      function parseEnvironment(env) {
        const endToken = '\\end{' + env + '}';
        let raw = '';
        while (!eof() && !startsWith(endToken)) { raw += peek(); index += 1; }
        if (startsWith(endToken)) index += endToken.length;
        if (env === 'array') raw = raw.replace(/^\s*\{[^}]*\}/, '');
        const rowTexts = raw.split(/\\\\/);
        const rows = [];
        for (let rowIndex = 0; rowIndex < rowTexts.length; rowIndex += 1) {
          const cells = rowTexts[rowIndex].split('&');
          const mtds = [];
          for (let cellIndex = 0; cellIndex < cells.length; cellIndex += 1) {
            let cellNode;
            try {
              cellNode = parseMath(cells[cellIndex]);
            } catch (error) {
              cellNode = h('mtext', null, cells[cellIndex]);
            }
            mtds.push(h('mtd', { key: 'c' + rowIndex + '-' + cellIndex }, cellNode));
          }
          rows.push(h('mtr', { key: 'r' + rowIndex }, mtds));
        }
        return h('mtable', { columnspacing: '0.6em', rowspacing: '0.3em' }, rows);
      }

      function parseCommand() {
        const name = readCommandName();
        if (name === '') return el('mo', null, '\\');
        if (name === 'frac' || name === 'dfrac' || name === 'tfrac') {
          const num = parseAtom();
          const den = parseAtom();
          return el('mfrac', null, [num, den]);
        }
        if (name === 'binom' || name === 'dbinom' || name === 'tbinom') {
          const top = parseAtom();
          const bottom = parseAtom();
          return el('mrow', null, [
            el('mo', null, '('),
            el('mfrac', { linethickness: '0' }, [top, bottom]),
            el('mo', null, ')'),
          ]);
        }
        if (name === 'sqrt') {
          skipSpaces();
          let degree = null;
          if (peek() === '[') {
            index += 1;
            degree = parseRow({ bracket: true });
            if (peek() === ']') index += 1;
          }
          const body = parseAtom();
          return degree !== null ? el('mroot', null, [body, degree]) : el('msqrt', null, [body]);
        }
        if (name === 'text' || name === 'textrm' || name === 'mbox' || name === 'operatorname') {
          return el('mtext', null, readRawGroup());
        }        if (name === 'mathrm' || name === 'mathbf' || name === 'mathit' || name === 'mathbb' || name === 'mathcal' || name === 'mathsf' || name === 'mathtt' || name === 'boldsymbol') {
          let text = readRawGroup().replace(/\\[A-Za-z]+/g, ' ').trim();
          if (name === 'mathbb') text = text.replace(/[RNZQCP]/g, (letter) => MATH_SET_LETTERS[letter] || letter);
          const variant = name === 'mathbf' || name === 'boldsymbol' ? 'bold' : (name === 'mathit' ? 'italic' : 'normal');
          return el('mtext', { mathvariant: variant }, text);
        }
        if (MATH_ACCENTS[name] !== undefined) {
          const base = parseAtom();
          return el('mover', { accent: 'true' }, [base, el('mo', null, MATH_ACCENTS[name])]);
        }
        if (name === 'left') {
          const open = readDelimiter();
          const inner = parseRow({ right: true });
          let close = null;
          if (startsWith('\\right')) {
            index += '\\right'.length;
            close = readDelimiter();
          }
          const parts = [];
          if (open !== '') parts.push(el('mo', { stretchy: 'true' }, open));
          parts.push(inner);
          if (close !== null && close !== '') parts.push(el('mo', { stretchy: 'true' }, close));
          return el('mrow', null, parts);
        }
        if (name === 'begin') {
          const env = readRawGroup();
          if (/(matrix|array|aligned|gathered|cases|split)/.test(env)) return parseEnvironment(env);
          return el('mtext', null, '\\begin{' + env + '}');
        }
        if (name === 'end') {
          readRawGroup();
          return el('mtext', null, '');
        }
        if (name === ',' || name === ';' || name === ':' || name === '!' || name === ' ') {
          const widths = { ',': '0.17em', ';': '0.28em', ':': '0.28em', '!': '0em', ' ': '0.25em' };
          return el('mspace', { width: widths[name] || '0.2em' });
        }
        if (name === 'quad') return el('mspace', { width: '1em' });
        if (name === 'qquad') return el('mspace', { width: '2em' });
        if (name === '{' || name === '}' || name === '|') return el('mo', null, name);
        if (name === '%' || name === '&' || name === '#' || name === '_' || name === '$') return el('mtext', null, name);
        if (MATH_FUNCTIONS.has(name)) return el('mi', { mathvariant: 'normal' }, name);
        if (MATH_SYMBOLS[name] !== undefined) {
          const symbol = MATH_SYMBOLS[name];
          return MATH_OPERATOR_NAMES.has(name) ? el('mo', null, symbol) : el('mi', null, symbol);
        }
        return el('mtext', null, '\\' + name);
      }

      return parseRow({});
    }

export function looksLikeMath(value) {
      const text = String(value === undefined || value === null ? '' : value).trim();
      if (text === '') return false;
      if (/^[\d\s.,]+$/.test(text)) return false;
      return /[A-Za-z\\^_{}=+\-*/<>()[\]|]/.test(text);
    }

export function MathML(props) {
      const source = typeof props.source === 'string' ? props.source : '';
      const node = React.useMemo(() => {
        try {
          return parseMath(source);
        } catch (error) {
          return null;
        }
      }, [source]);
      if (node === null) return h('code', { className: 'dsh-drill-math-fallback' }, source);
      return h('span', {
        className: props.display ? 'dsh-drill-math dsh-drill-math-block' : 'dsh-drill-math',
        'data-math': props.display ? 'block' : 'inline',
      }, h('math', { display: props.display ? 'block' : 'inline' }, node));
    }
