// What a formula may cost and draw before it is drawn (src/math-guard.ts, items 61-63), ported from the old page's tests:
// its length, how often it may expand a command of its own, and what it uses that could lay words over others.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import katex from 'katex';
import { asWritten, expansions, judge, MATH, tooLong, uses, WHY } from '../../src/math-guard.ts';

test('a formula longer than the page draws says so with both numbers; one within the bound says nothing', () => {
  assert.equal(tooLong('x'.repeat(MATH.chars)), '');
  assert.equal(tooLong('x'.repeat(50000)), 'it is 50,000 characters long, and a formula is drawn up to 4,000');
});

test('a formula that defines no command gets the usual expansions; one that defines its own gets few, fewer the longer it is', () => {
  assert.equal(expansions('\\frac{a}{b} + \\dots + \\iff'), 300);
  assert.equal(expansions('\\definecolor x'), 300, 'a longer name that starts alike is no definition');
  for (const how of ['\\def\\a{x}', '\\gdef\\a{x}', '\\edef\\a{x}', '\\xdef\\a{x}', '\\let\\a\\b', '\\newcommand{\\a}{x}', '\\renewcommand\\a{x}', '\\providecommand\\a{x}', '\\global\\def\\a{x}', '\\long\\def\\a{x}', '\\futurelet\\a\\b\\c'])
    assert.ok(expansions(how + ' \\a') <= 300 && expansions(how + 'y'.repeat(3000)) <= 2, how);
  const bomb = '\\def\\a{' + 'x'.repeat(900) + '}' + '\\a'.repeat(300);
  assert.equal(expansions(bomb), 3);
  assert.equal(expansions('\\def\\a{' + 'x'.repeat(8000) + '}\\a'), 1);
});

test('with those expansions a definition used again and again is refused quickly, and an ordinary one is drawn', () => {
  const bomb = '\\def\\a{' + 'x'.repeat(900) + '}' + '\\a'.repeat(300), t = performance.now();
  assert.throws(() => katex.renderToString(bomb, { throwOnError: true, maxExpand: expansions(bomb) }), /expansion/i);
  assert.ok(performance.now() - t < 2000, 'not after half a minute');
  const fine = '\\newcommand{\\Rn}{\\mathbb{R}^n} f\\colon \\Rn \\to \\Rn';
  assert.match(katex.renderToString(fine, { throwOnError: true, maxExpand: expansions(fine) }), /katex/);
});

test('a formula that is not drawn is shown as written, whole: nothing of it is cut away, however long', () => {
  assert.equal(asWritten('\\frac{1}{', false), '$\\frac{1}{$');
  assert.equal(asWritten('a+b', true), '$$a+b$$');
  assert.equal(asWritten('x'.repeat(50000), false), `$${'x'.repeat(50000)}$`);
  const loss = Array.from({ length: 5 }, (_, i) => `\\bx_{${i}} + \\lambda_${i} \\| \\hat{d}_${i} - d_${i} \\|^2 + `.repeat(2)).join('\n') + '\\text{weight } \\lambda_n = 100';
  assert.ok(asWritten(loss, true).endsWith('\\text{weight } \\lambda_n = 100$$'), 'the last term of a long formula is there');
});

const rule = (drawn: readonly string[], written: readonly string[], why: string, display = false) => {
  for (const tex of drawn) assert.equal(judge(tex, display), '', `drawn: ${tex}`);
  for (const tex of written) assert.equal(judge(tex, display), why, `shown as written: ${tex}`);
};

test('a lap of any kind is shown as written, in text too; the slash KaTeX sets a struck-through sign with is drawn', () => rule(
  ['a \\not= b', 'a \\neq b', 'x \\not\\in A', 'x \\notin A', 'A \\not\\subset B', '\\not\\exists x', '\\nexists x', '\\ne'],
  ['\\mathllap{x}', '\\mathrlap{x}', '\\mathclap{x}', '\\llap{x}', '\\rlap{/}p', '\\clap{x}', '\\text{do \\llap{not}}', '\\frac{\\mathllap{x}}{2}', 'x^{\\mathrlap{y}}',
    'a\\mathrlap{\\kern40em\\text{not}}b', 'x = y \\mathrlap{\\quad\\text{(by Lemma 2)}}', '\\mathrlap{\\@not\\text{not}}', '\\mathchoice{x}{\\mathllap{x}}{x}{x}'],
  WHY.lap));

test('a smash is shown as written for what it does, letting the formula overlap the lines above or below; \\hphantom, a smash of a phantom, is drawn', () => rule(
  ['\\hphantom{ab} x', '\\phantom{x} y', '\\vphantom{\\int} w', '\\mathstrut x', '\\smash{\\phantom{x}} y'],
  ['\\smash{x}', '\\smash[t]{x}', '\\smash{\\sum_{i=1}^n} x_i', '\\smash[t]{\\raisebox{3em}{hidden}}', '\\text{ok}\\smash{\\raisebox{-1em}{x}}', '\\smash{\\bar x}'],
  WHY.smash));

test('a raised or lowered box is shown as written: it moves words up or down', () => rule(
  ['x^2', 'x_{i_1}'],
  ['\\raisebox{0.1em}{x}', '\\raisebox{-3em}{x}', '\\text{ok \\raisebox{1em}{not}}'],
  WHY.vertical));

test('a rule thicker than a line both ways, or of negative size, is shown as written; a strut and a thin line are drawn', () => rule(
  ['\\rule{0pt}{1.2em}\\tilde{x}', '\\left(\\rule{0pt}{1em}\\hat{x}\\right)', '\\rule{3em}{0.1em}', '\\rule{0.1em}{3em}', '\\rule{0.15em}{0.15em}', 'a\\rule{2em}{0pt}b'],
  ['\\rule{0.2em}{0.2em}', '\\rule{6.4em}{1.3em}', '\\rule{1em}{-1em}', 'a\\rule{-1em}{0pt}b', '\\Huge\\rule{0.1em}{0.1em}', '\\text{a \\rule{1em}{1em}}', '\\rule{3pt}{3pt}'],
  WHY.bar));

test('a fraction bar thicker than a line, or a negative one, is shown as written; ordinary fractions are drawn', () => rule(
  ['\\frac{a}{b}', '\\dfrac{a}{b}', '\\binom{n}{k}', '{a \\atop b}', '\\genfrac{}{}{0pt}{}{a}{b}', '\\genfrac(){0.1em}{}{a}{b}', '\\cfrac{1}{1+\\cfrac{1}{x}}', '{a \\above 1pt b}'],
  ['\\genfrac{}{}{1.3em}{}{a}{b}', '{a \\above 1.3em b}', '\\genfrac{}{}{-1em}{}{a}{b}', '\\genfrac{}{}{0.2em}{}{a}{b}'],
  WHY.bar));

test('a row moved up is drawn while, by KaTeX\'s own sizes, no row reaches into the next, up to half an em; past that, into the next row, or on a line of its own it is shown as written', () => rule(
  ['\\begin{aligned} a &= b \\\\[4pt] &= c \\end{aligned}', '\\begin{cases} 1 & x>0 \\\\ 0 & \\text{else} \\end{cases}', '\\begin{pmatrix}1&0\\\\0&1\\end{pmatrix}', '\\substack{i<n\\\\j<m}',
    '\\begin{smallmatrix}a&b\\\\c&d\\end{smallmatrix}', '\\begin{array}{c|c} a & b \\\\ \\hline c & d \\end{array}', 'a \\\\[2pt] b',
    '\\begin{aligned} a &= b \\\\[-1ex] &= c \\end{aligned}', '\\begin{aligned} a &= b \\\\[-2pt] &= c \\end{aligned}', '\\begin{bmatrix} a & b \\\\[-0.5em] c & d \\end{bmatrix}',
    '\\begin{aligned} x &= 1 \\\\[-1ex] y &= 2 \\\\[-1ex] z &= 3 \\end{aligned}', '\\begin{matrix}\\text{not}\\\\[-0.45em]\\text{MMM}\\end{matrix}'],
  ['\\begin{aligned}&\\text{not approved}\\\\[-1.15em]&\\text{MMMMMMMM}\\end{aligned}', '\\begin{matrix}a\\\\[-1.2em]b\\end{matrix}', '\\substack{a\\\\[-1em]b}', '\\begin{array}{l}x\\\\[-3em]y\\end{array}',
    'a \\\\[-1ex] b', '\\def\\arraystretch{0.2}\\begin{matrix}a\\\\b\\end{matrix}', '\\begin{aligned} \\dfrac{a}{b} &= c \\\\[-1ex] \\dfrac{d}{e} &= f \\end{aligned}',
    '\\begin{matrix}\\text{p}\\\\[-0.45em]\\text{d}\\end{matrix}', '\\begin{aligned}&\\text{not approved}\\\\[-0.4em]&\\text{████}\\end{aligned}', '\\begin{array}{l} a \\\\[-0.2em] \\hline b \\end{array}',
    '\\begin{aligned} &\\text{approved} \\\\[-0.5em] \\text{not} \\end{aligned}'],
  WHY.rows));

test('space going back is shown as written before the formula\'s first letter, or past a third of an em in one row, in the size of what it moves', () => rule(
  ['a\\!\\!b', '\\int\\!\\!\\int_D f', 'x\\mkern-3mu y', 'a \\hspace{-0.2em} b', 'a \\coloneqq b', 'a \\coloneqq b \\eqqcolon c', 'f\\colon A \\to B', 'a\\kern1em b', 'f\\!\\left(x\\right)',
    '\\left(\\!x\\right)', 'a\\kern-0.3em b\\kern0.04em c', 'x\\kern-0.35em y', '\\mathchoice{a\\!\\!b}{a\\!\\!b}{a\\!\\!b}{a\\!\\!b}', '\\llbracket x', '\\mathrm{d}\\!x', '\\Huge a\\kern-0.2em b',
    '{\\scriptsize x\\kern-0.2em y}'],
  ['\\kern-0.1em x', '\\!x', '{\\kern-0.45em}{\\kern-0.45em}\\text{not}', '\\kern-0.95em\\text{unacceptable}', '\\frac{\\kern-0.3em\\text{un}}{2}', 'a\\!\\!\\!b', 'a\\hspace{-0.5em}b',
    'a\\kern-0.2em b\\kern-0.2em c', 'a{\\kern-0.2em}{\\kern-0.2em}b', 'a\\mkern-4mu b\\kern-0.2em c', 'a\\text{\\kern-0.2em}\\text{\\kern-0.2em}b', 'a\\kern-0.2em\\kern0em\\kern-0.2em b',
    'a\\negthickspace b\\negmedspace c', 'a\\hskip-0.4em b', 'a\\mskip-7mu b', 'a\\kern-4pt b', 'a\\Huge\\kern-0.2em b', 'a^{\\!\\!\\!b}', '\\mathchoice{a\\kern-0.4em b}{a}{a}{a}', '\\def\\h{\\kern-0.2em}a\\h b\\h c', 'a \\kern-80em \\text{moved away}',
    'f\\!\\left(x\\right) + g\\!\\left(y\\right) + h\\!\\left(z\\right)', '\\dotsi', '\\int\\!\\!\\!\\int\\!\\!\\!\\int'],
  WHY.back));

test('a character of no width, or a rule thinner than a line, is not the formula\'s first letter: space going back after it is still before the first letter', () => rule(
  ['x\\kern-0.1em y', '\\rule{0.15em}{0pt}\\kern-0.1em x'],
  ['\\char"200B\\kern-0.35em\\text{incorrect}', '\\char"200B\\kern-3.5pt\\text{\\scriptsize incorrect}', '\\rule{0.01em}{0pt}\\kern-0.35em\\text{unacceptable}', '\u200b\\kern-0.3em x',
    '\\char"200C\\kern-0.3em x', '\\char"200D\\kern-0.3em x', '\\char"034F\\kern-0.3em x', '\\char"2060\\kern-0.3em x', '\\char"FEFF\\kern-0.3em x', '\\char"0301\\kern-0.3em x', '\\char"00A0\\kern-0.3em x',
    '\\char"3000\\kern-0.3em x', '\\text{\\char"200B}\\kern-0.3em x', '\\hphantom{\\char"200B}\\kern-0.3em x', '\\mathord{\\char"200B}\\!x', '\\rule{0.1em}{2em}\\kern-0.3em x'],
  WHY.back));

test('space going back counts in the size of what it moves: a smaller size shrinks the third of an em, a sub- or superscript does not', () => rule(
  ['{\\scriptsize x\\kern-0.2em y}', 'x^{a\\kern-0.3em b}', '{\\Large x\\kern-0.3em y}', 'x\\kern-3pt y'],
  ['x\\kern-0.3em{\\scriptsize y}', 'x\\kern-3.5pt{\\scriptsize y}', '{\\scriptsize x}\\kern-0.3em y', 'x\\kern-0.3em{\\scriptstyle y}', 'x\\mkern-5mu{\\scriptscriptstyle y}', '{\\tiny x\\kern-0.3em y}',
    'x\\kern-0.2em y + {\\tiny z}', '\\begin{aligned} a &= x\\kern-0.3em{\\scriptsize y} \\end{aligned}'],
  WHY.back));

test('space going back that reaches a word is shown as written, whatever its size: right next to it, or more than the signs between can make up', () => rule(
  ['x\\!y', '\\mathrm{d}\\!x', '\\sin\\!\\left(x\\right)', '\\log\\!x', '\\text{if } x\\!y', '\\text{if } x\\,\\!y', '\\text{for } a, b\\!\\!c'],
  ['\\text{not}\\kern-0.35em\\text{MM}', '\\text{not}\\kern-0.05em\\text{MM}', '\\text{not}\\!x', 'x\\!\\text{not}', '\\mathrm{not}\\kern-0.1em\\mathrm{MM}', '\\mathbf{no}\\!x', '\\operatorname{argmin}\\!x',
    '\\text{not}\\mathrel{\\kern-0.1em}\\text{MM}', '\\text{not}{\\kern-0.1em}x', '\\text{not}\\char"200B\\kern-0.1em x', 'x\\kern-0.1em\\char"200B\\text{MM}', '\\text{not\\kern-0.1em MM}', '\\textrm{no}\\!x',
    '\\begin{aligned} \\text{not} &\\kern-0.1em\\text{MM} \\end{aligned}', '\\TeX\\!x', '\\text{not}\\rule{0.15em}{0pt}\\kern-0.35em\\mathit{M}', '\\text{not}.\\kern-0.35em x', 'x\\kern-0.35em.\\text{MM}',
    '\\text{a}\\,\\kern-0.3em x'],
  WHY.back));

test('the thin space KaTeX puts between a word and a \\left( after it may be taken back, outside scripts and fractions: nothing more', () => rule(
  ['\\mathrm{KL}\\!\\left(q \\,\\|\\, p\\right)', '\\operatorname{diag}\\!\\left(x\\right)', '\\text{softmax}\\!\\left(z\\right)', '\\mathbb{E}_{x \\sim p}\\!\\left[ \\log q(x) \\right] - \\mathrm{KL}\\!\\left(q \\,\\|\\, p\\right)',
    '\\mathrm{KL}{\\!}\\left(q\\right)'],
  ['\\mathrm{KL}\\!\\!\\left(q\\right)', '\\mathrm{KL}\\kern-0.2em\\left(q\\right)', '{\\scriptstyle \\mathrm{KL}\\!\\left(x\\right)}', 'x^{\\mathrm{KL}\\!\\left(y\\right)}', '\\frac{\\mathrm{KL}\\!\\left(y\\right)}{2}',
    '\\left(\\text{a}\\!\\right)', '\\mathrm{KL}\\!\\bigl(q\\bigr)', '\\mathrm{KL}\\!(q)'],
  WHY.back));

test('KaTeX\'s own commands whose space going back lies between their own signs are drawn, as are its tight signs', () => rule(
  ['\\llbracket 1,n \\rrbracket', '\\mathbb{1}\\llbracket x > 0 \\rrbracket', '\\llbracket x', '\\lBrace x \\rBrace', 'x_1 \\dotsi x_n', '\\int \\dotsi \\int f', '\\TeX', '\\LaTeX', '\\KaTeX', '\\models', '\\iint f',
    '\\colon A \\to B', '\\coloneqq', 'a \\coloneqq b \\coloneqq c \\coloneqq d \\coloneqq e \\coloneqq f \\coloneqq g', 'a \\Coloneqq b \\dblcolon c \\coloncolon d \\coloneq e \\eqcolon f \\colonapprox g \\colonsim h \\simcolon i',
    '\\text{\\TeX{} and \\LaTeX}', '\\dddot{x} + \\ddddot{y}', 'a \\minuso b', '\u2254', 'x \u2258 y', '\\begin{aligned} a &\\coloneqq 1 \\\\ b &\\coloneqq 2 \\\\ c &\\coloneqq 3 \\\\ d &\\coloneqq 4 \\\\ e &\\coloneqq 5 \\\\ f &\\coloneqq 6 \\end{aligned}'],
  [], WHY.back, true));

test('the third of an em counts per row of an environment and per line', () => rule(
  ['\\begin{aligned} a &= f\\!\\left(x\\right) \\\\ &= g\\!\\left(y\\right) \\\\ &= h\\!\\left(z\\right) \\end{aligned}', '\\begin{gathered} \\int\\!\\!\\int_D f \\\\ \\int\\!\\!\\int_E g \\end{gathered}',
    'a\\!\\!b \\\\ c\\!\\!d', '\\begin{pmatrix} a\\!\\!b & c \\\\ d & e\\!\\!f \\end{pmatrix}', '\\begin{cases} f\\!\\left(x\\right) & x > 0 \\\\ g\\!\\left(x\\right) & x \\le 0 \\end{cases}'],
  ['\\int\\!\\!\\int_D f \\, dA = \\int\\!\\!\\int_E g \\, dA', '\\begin{aligned} a\\!\\!b &= c\\!\\!d \\end{aligned}', '\\begin{pmatrix} a\\!\\!b & c\\!\\!d \\end{pmatrix}', 'x\\!\\!\\begin{matrix} a\\!\\!b \\end{matrix}'],
  WHY.back, true));

test('a right-to-left mark inside a formula reverses its words: such a formula is shown as written, and those marks are made visible there', () => {
  rule(['\\text{plain}'], ['\\text{\u202edevorppa ton}', '\\text{a\u202bb}', '\\text{a\u202ab}', '\\text{a\u202cb}', '\\text{a\u202db}', '\\text{a\u2066b}', '\\text{a\u2067b}', '\\text{a\u2068b}', '\\text{a\u2069b}',
    'x\u202e y', '\\char"202E\\text{devorppa ton}', '\\text{a\u200fb}', '\\text{a\u061cb}', '\\frac{1}{' + '\u202e'], WHY.rtl);
  assert.equal(asWritten('\\text{\u202edevorppa ton}', false), '$\\text{⟨U+202E⟩devorppa ton}$');
  assert.equal(asWritten('a\u2066b\u2069', true), '$$a⟨U+2066⟩b⟨U+2069⟩$$');
});

test('KaTeX\'s own expanded commands count too: what it draws is read, and the MathML beside it is not', () => {
  assert.equal(judge('\\vphantom{\\text{MMMM}}\\kern-0.1em x', false), WHY.back, 'a letter of no width is not where the formula starts');
  assert.equal(judge('\\not\\kern-0.1em x', false), WHY.back, 'nor the slash of \\not');
  assert.equal(judge('\\bigl(\\!x', false), '', 'a sized delimiter is a letter');
  assert.equal(judge('\\sqrt{\\!x}', false), '', 'so is the root sign');
  assert.equal(judge('x \\quad y', true), '');
  assert.equal(judge('\\def\\coloneqq{\\kern-1em}x\\coloneqq\\coloneqq y', false), WHY.back, 'a command of KaTeX\'s that the author defines again is the author\'s');
});

test('a phantom\'s own room is read too: uses() takes the parse as it is', () => {
  const parse = (tex: string) => (katex as unknown as { __parse(t: string, o: object): unknown }).__parse(tex, { throwOnError: true, trust: false, strict: 'ignore', maxSize: 12 });
  assert.equal(uses(parse('a\\!\\!b')), '');
  assert.equal(uses(parse('\\kern-0.1em x')), WHY.back);
});

test('a \\vphantom leaves nothing behind: what lies in it, of no width and not drawn, counts toward no step back before or after it', () => rule(
  ['a\\vphantom{\\tiny b}\\!\\!c', 'a\\vphantom{\\scriptscriptstyle b}\\!\\!c', 'a\\vphantom{b\\!\\!}\\!c', 'a\\!\\!\\vphantom{b\\!}c', 'x\\vphantom{\\int\\!\\!}\\!\\!y', 'x\\mathstrut\\!\\!y', '\\sqrt{x\\mathstrut}\\!\\!y'],
  ['a\\vphantom{b}\\!\\!\\!c', '\\vphantom{x}\\!y', '\\text{not}\\vphantom{x}\\!y', '\\text{not}\\vphantom{xxxx}\\kern-0.1em\\text{MM}', 'x\\vphantom{\\int}\\!\\!\\!y'],
  WHY.back));

test('what master still loses, as the README lists it: real formulas whose step back the rule cannot tell from one that covers words', () => rule(
  [],
  ['X \\perp\\!\\!\\!\\perp Y', '\\hat{\\mkern-1mu x}', '\\mathrm{softmax}\\!\\big(z\\big)', '\\mathrm{Var}\\![X]'],
  WHY.back));

test('the size bounds of a drawing: 200 levels deep and 12,000 elements', async () => {
  const { MATH: m } = await import('../../src/math-guard.ts');
  assert.equal(m.depth, 200);
  assert.equal(m.nodes, 12000);
});
