import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

// math.js builds React elements for its MathML tree. Intercept the bare React
// import so the parser can be exercised directly in Node without a browser.
const reactSource = [
  'const React = {',
  '  createElement(type, props, ...children) { return { type, props: { ...(props || {}), children } }; },',
  '  cloneElement(node, props) { return { ...node, props: { ...(node.props || {}), ...props } }; },',
  '};',
  'export default React;',
].join('\n');
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'react') {
      return { url: 'data:text/javascript;charset=utf-8,' + encodeURIComponent(reactSource), shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});

const { parseMath, mathTextOf } = await import('../src/client/math.js');

test('parseMath maps LaTeX operators and accents without leaking raw commands', () => {
  const equations = [
    'c_t = f_t \\odot c_{t-1} + i_t \\odot \\tilde{c}_t',
    'h_t = o_t \\odot \\tanh(c_t)',
    'f_t = \\sigma(W_f x_t + U_f h_{t-1} + b_f)',
    'c_t = 0.5 \\times 2.0 + 0.8 \\times 1.0 = 1.8',
  ];
  for (const source of equations) {
    const text = mathTextOf(parseMath(source));
    assert.doesNotMatch(text, /\\[A-Za-z]/, source + ' should not leak a raw command');
  }
  const odotText = mathTextOf(parseMath('a \\odot b \\odot c'));
  assert.equal((odotText.match(/⊙/g) || []).length, 2);
  assert.doesNotMatch(odotText, /\\odot/);
});
