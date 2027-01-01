import katex from 'katex';

// Reconstructs clean LaTeX from:
// 1. Explicit DOM annotations / attributes (`data-math`, `data-latex`, `<annotation>`, etc.)
// 2. Standard MathML (`<math>` without `<annotation>`, e.g. MathJax v3 / Word / Safari)
// 3. Visual KaTeX `.katex-html` DOM fragments (Gemini `output: "html"`, or manual mouse drag-selection
//    across a formula on Gemini / ChatGPT / DeepSeek where `.katex-mathml` sits outside the selection Range).

const UNICODE_TO_LATEX: Record<string, string> = {
  // Lowercase Greek
  α: '\\alpha',
  β: '\\beta',
  γ: '\\gamma',
  δ: '\\delta',
  ϵ: '\\epsilon',
  ε: '\\varepsilon',
  ζ: '\\zeta',
  η: '\\eta',
  θ: '\\theta',
  ϑ: '\\vartheta',
  ι: '\\iota',
  κ: '\\kappa',
  ϰ: '\\varkappa',
  λ: '\\lambda',
  μ: '\\mu',
  ν: '\\nu',
  ξ: '\\xi',
  π: '\\pi',
  ϖ: '\\varpi',
  ρ: '\\rho',
  ϱ: '\\varrho',
  σ: '\\sigma',
  ς: '\\varsigma',
  τ: '\\tau',
  υ: '\\upsilon',
  ϕ: '\\phi',
  φ: '\\varphi',
  χ: '\\chi',
  ψ: '\\psi',
  ω: '\\omega',
  // Uppercase Greek
  Γ: '\\Gamma',
  Δ: '\\Delta',
  Θ: '\\Theta',
  Λ: '\\Lambda',
  Ξ: '\\Xi',
  Π: '\\Pi',
  Σ: '\\Sigma',
  Υ: '\\Upsilon',
  Φ: '\\Phi',
  Ψ: '\\Psi',
  Ω: '\\Omega',
  // Special math letters
  'ℓ': '\\ell',
  'ℏ': '\\hbar',
  '∂': '\\partial',
  '∇': '\\nabla',
  '∞': '\\infty',
  '∅': '\\emptyset',
  'ℜ': '\\Re',
  'ℑ': '\\Im',
  'ℵ': '\\aleph',
  // Binary operators & relations
  '−': '-',
  '–': '-',
  '⋅': '\\cdot',
  '×': '\\times',
  '÷': '\\div',
  '±': '\\pm',
  '∓': '\\mp',
  '⊕': '\\oplus',
  '⊖': '\\ominus',
  '⊗': '\\otimes',
  '⊙': '\\odot',
  '∘': '\\circ',
  '∙': '\\bullet',
  '∗': '*',
  '⋆': '\\star',
  '≤': '\\le',
  '⩽': '\\leqslant',
  '≥': '\\ge',
  '⩾': '\\geqslant',
  '≠': '\\neq',
  '≈': '\\approx',
  '≡': '\\equiv',
  '≅': '\\cong',
  '∼': '\\sim',
  '≃': '\\simeq',
  '∝': '\\propto',
  '≪': '\\ll',
  '≫': '\\gg',
  '∈': '\\in',
  '∉': '\\notin',
  '∋': '\\ni',
  '⊂': '\\subset',
  '⊃': '\\supset',
  '⊆': '\\subseteq',
  '⊇': '\\supseteq',
  '∪': '\\cup',
  '∩': '\\cap',
  '∖': '\\setminus',
  '∧': '\\land',
  '∨': '\\lor',
  '¬': '\\neg',
  '∀': '\\forall',
  '∃': '\\exists',
  '→': '\\to',
  '←': '\\leftarrow',
  '↔': '\\leftrightarrow',
  '⇒': '\\Rightarrow',
  '⇐': '\\Leftarrow',
  '⇔': '\\Leftrightarrow',
  '↦': '\\mapsto',
  '↑': '\\uparrow',
  '↓': '\\downarrow',
  '∑': '\\sum',
  '∏': '\\prod',
  '∐': '\\coprod',
  '∫': '\\int',
  '∬': '\\iint',
  '∭': '\\iiint',
  '∮': '\\oint',
  '∣': '\\mid',
  '∥': '\\|',
  '‖': '\\|',
  '⊥': '\\perp',
  '⊤': '\\top',
  '∠': '\\angle',
  '△': '\\triangle',
  '⟨': '\\langle',
  '⟩': '\\rangle',
  '⌊': '\\lfloor',
  '⌋': '\\rfloor',
  '⌈': '\\lceil',
  '⌉': '\\rceil',
  '…': '\\dots',
  '⋯': '\\cdots',
  '⋮': '\\vdots',
  '⋱': '\\ddots',
  '′': "'",
  '″': "''",
  '‴': "'''",
  '†': '\\dagger',
  '‡': '\\ddagger',
};

const STANDARD_OPERATORS = new Set([
  'arccos',
  'arcsin',
  'arctan',
  'arg',
  'cos',
  'cosh',
  'cot',
  'coth',
  'csc',
  'deg',
  'det',
  'dim',
  'exp',
  'gcd',
  'hom',
  'inf',
  'injlim',
  'ker',
  'lg',
  'lim',
  'liminf',
  'limsup',
  'ln',
  'log',
  'max',
  'min',
  'Pr',
  'projlim',
  'sec',
  'sin',
  'sinh',
  'sup',
  'tan',
  'tanh',
]);

const ACCENT_GLYPH_TO_CMD: Record<string, string> = {
  '^': '\\hat',
  'ˆ': '\\hat',
  '\u0302': '\\hat',
  '~': '\\tilde',
  '˜': '\\tilde',
  '\u0303': '\\tilde',
  'ˉ': '\\bar',
  '¯': '\\bar',
  '-': '\\bar',
  '‾': '\\bar',
  '\u0304': '\\bar',
  '˙': '\\dot',
  '\u0307': '\\dot',
  '¨': '\\ddot',
  '\u0308': '\\ddot',
  '→': '\\vec',
  '⃗': '\\vec',
  'ˇ': '\\check',
  '\u030c': '\\check',
  '˘': '\\breve',
  '\u0306': '\\breve',
  '´': '\\acute',
  '`': '\\grave',
};

function stripInvisibleChars(raw: string): string {
  return raw
    .replace(/[\u200b-\u200d\ufeff\u2060-\u2064]/g, '')
    .replace(/\u00a0/g, ' ');
}

/**
 * Normalizes Mathematical Alphanumeric Symbols (U+1D400..U+1D7FF) if present
 * and converts math symbols / Greek characters into LaTeX tokens.
 */
function convertMathCharsToLatex(input: string, insideTextMode = false): string {
  const cleaned = stripInvisibleChars(input);
  if (insideTextMode) {
    return cleaned.replace(/([#$%&_{}])/g, '\\$1');
  }
  let out = '';
  for (const ch of Array.from(cleaned)) {
    const code = ch.codePointAt(0) ?? 0;
    // Mathematical Bold A-Z (1D400..1D419), a-z (1D41A..1D433)
    if (code >= 0x1d400 && code <= 0x1d419) {
      out = joinLatex(out, `\\mathbf{${String.fromCharCode(65 + (code - 0x1d400))}}`);
      continue;
    }
    if (code >= 0x1d41a && code <= 0x1d433) {
      out = joinLatex(out, `\\mathbf{${String.fromCharCode(97 + (code - 0x1d41a))}}`);
      continue;
    }
    // Mathematical Italic A-Z (1D434..1D44D), a-z (1D44E..1D467), ℎ (210E)
    if (code >= 0x1d434 && code <= 0x1d44d) {
      out = joinLatex(out, String.fromCharCode(65 + (code - 0x1d434)));
      continue;
    }
    if (code >= 0x1d44e && code <= 0x1d467) {
      out = joinLatex(out, String.fromCharCode(97 + (code - 0x1d44e)));
      continue;
    }
    if (ch === 'ℎ') {
      out = joinLatex(out, 'h');
      continue;
    }
    // Mathematical Bold Digits (1D7CE..1D7D7)
    if (code >= 0x1d7ce && code <= 0x1d7d7) {
      out = joinLatex(out, String.fromCharCode(48 + (code - 0x1d7ce)));
      continue;
    }
    if (ch === '{') {
      out = joinLatex(out, '\\{');
      continue;
    }
    if (ch === '}') {
      out = joinLatex(out, '\\}');
      continue;
    }
    if (ch === '%') {
      out = joinLatex(out, '\\%');
      continue;
    }
    const mapped = UNICODE_TO_LATEX[ch];
    if (mapped) {
      out = joinLatex(out, mapped);
    } else {
      out = joinLatex(out, ch);
    }
  }
  return out;
}

function joinLatex(left: string, right: string): string {
  if (!left) return right;
  if (!right) return left;
  if (left.endsWith(' ') && right.startsWith(' ')) {
    return left + right.trimStart();
  }
  // Prevent `\cdot` + `W` from fusing into `\cdotW`
  if (/\\[a-zA-Z]+$/.test(left) && /^[a-zA-Z0-9]/.test(right)) {
    return `${left} ${right}`;
  }
  return left + right;
}

function wrapScriptArg(arg: string): string {
  const t = arg.trim();
  if (!t) return '{}';
  if (/^[a-zA-Z0-9]$/.test(t)) return t;
  return `{${t}}`;
}

function parseEmStyle(styleVal: string | null | undefined): number | null {
  if (!styleVal) return null;
  const m = /(-?\d+(?:\.\d+)?)em/.exec(styleVal);
  return m ? Number(m[1]) : null;
}

function getDirectVlistRows(container: Element): HTMLElement[] {
  const vlistT = container.matches('.vlist-t')
    ? container
    : container.querySelector(':scope > .vlist-t') ?? container.querySelector('.vlist-t');
  if (!vlistT) return [];
  const firstVlistR = vlistT.querySelector(':scope > .vlist-r');
  const vlist = firstVlistR?.querySelector(':scope > .vlist');
  if (!vlist) return [];
  return Array.from(vlist.children).filter(
    (c): c is HTMLElement => c instanceof HTMLElement && c.tagName === 'SPAN'
  );
}

function computeRowOffsetEm(row: HTMLElement): number | null {
  const top = parseEmStyle(row.style.top);
  if (top === null) return null;
  const pstrutEl = row.querySelector<HTMLElement>(':scope > .pstrut');
  const pstrut = parseEmStyle(pstrutEl?.style.height) ?? 2.7;
  return top + pstrut;
}

function mapDelimiterLatex(raw: string): string {
  const s = stripInvisibleChars(raw).trim();
  if (!s || s === '.') return '.';
  if (s === '{') return '\\{';
  if (s === '}') return '\\}';
  return UNICODE_TO_LATEX[s] ?? s;
}

function katexChildrenToLatex(el: Element): string {
  let acc = '';
  for (const child of Array.from(el.childNodes)) {
    acc = joinLatex(acc, katexNodeToLatex(child));
  }
  return acc;
}

function katexNodeToLatex(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) {
    return convertMathCharsToLatex(node.textContent ?? '');
  }
  if (!(node instanceof Element)) return '';

  const tag = node.tagName.toUpperCase();
  if (
    tag === 'SVG' ||
    tag === 'PATH' ||
    tag === 'LINE' ||
    tag === 'RECT' ||
    tag === 'G' ||
    tag === 'STYLE' ||
    tag === 'SCRIPT'
  ) {
    return '';
  }

  const cls = node.classList;
  if (
    cls.contains('katex-mathml') ||
    cls.contains('strut') ||
    cls.contains('pstrut') ||
    cls.contains('vlist-s') ||
    cls.contains('nulldelimiter') ||
    cls.contains('arraycolsep') ||
    cls.contains('hide-tail') ||
    cls.contains('frac-line') ||
    cls.contains('overline-line') ||
    cls.contains('underline-line') ||
    cls.contains('stretchy')
  ) {
    return '';
  }

  // Spacing nodes
  if (cls.contains('mspace')) {
    const htmlEl = node as HTMLElement;
    const mr = parseEmStyle(htmlEl.style.marginRight);
    if (mr !== null) {
      if (mr < -0.05) return '\\!';
      if (mr >= 1.8) return '\\qquad ';
      if (mr >= 0.9) return '\\quad ';
      if (mr >= 0.15) return ' ';
    }
    return '';
  }

  // Text mode (\text{...})
  if (cls.contains('text') || cls.contains('textrm')) {
    const raw = stripInvisibleChars(node.textContent ?? '');
    return raw ? `\\text{${convertMathCharsToLatex(raw, true)}}` : '';
  }

  // Fractions (\frac{num}{den})
  if (cls.contains('mfrac')) {
    const rows = getDirectVlistRows(node);
    const fracLineIdx = rows.findIndex(r => Boolean(r.querySelector('.frac-line')));
    const contentRows = rows.filter(r => !r.querySelector('.frac-line'));
    if (contentRows.length >= 2) {
      const topA = parseEmStyle(contentRows[0].style.top);
      const topB = parseEmStyle(contentRows[contentRows.length - 1].style.top);
      let numRow: HTMLElement;
      let denRow: HTMLElement;
      if (topA !== null && topB !== null && topA !== topB) {
        // More negative `top` is higher on screen -> numerator
        if (topA < topB) {
          numRow = contentRows[0];
          denRow = contentRows[contentRows.length - 1];
        } else {
          numRow = contentRows[contentRows.length - 1];
          denRow = contentRows[0];
        }
      } else if (fracLineIdx > 0 && rows.length >= 3) {
        // KaTeX makeVList emits denominator first (below bar), `.frac-line` middle, numerator last (above bar)
        denRow = rows[0];
        numRow = rows[rows.length - 1];
      } else {
        denRow = contentRows[0];
        numRow = contentRows[contentRows.length - 1];
      }
      return `\\frac{${katexChildrenToLatex(numRow).trim()}}{${katexChildrenToLatex(denRow).trim()}}`;
    }
  }

  // Roots (\sqrt{x} or \sqrt[n]{x})
  if (cls.contains('sqrt')) {
    const rootIdxEl = node.querySelector(':scope > .root');
    const indexLatex = rootIdxEl ? katexChildrenToLatex(rootIdxEl).trim() : '';
    const rows = getDirectVlistRows(node).filter(
      r => !r.querySelector('.hide-tail') && !r.querySelector('svg')
    );
    const radicand = rows.length
      ? rows.map(r => katexChildrenToLatex(r).trim()).find(Boolean) ?? ''
      : katexChildrenToLatex(node).trim();
    return indexLatex ? `\\sqrt[${indexLatex}]{${radicand}}` : `\\sqrt{${radicand}}`;
  }

  // Subscripts & Superscripts (.msupsub)
  if (cls.contains('msupsub')) {
    const vlistT = node.querySelector(':scope > .vlist-t') ?? node.querySelector('.vlist-t');
    const rows = getDirectVlistRows(node).filter(r => stripInvisibleChars(r.textContent ?? '').trim().length > 0);
    if (!rows.length) return '';
    if (rows.length === 1) {
      const val = katexChildrenToLatex(rows[0]).trim();
      if (!val) return '';
      const dy = computeRowOffsetEm(rows[0]);
      const isSub = dy !== null ? dy > 0 : Boolean(vlistT?.classList.contains('vlist-t2'));
      return `${isSub ? '_' : '^'}${wrapScriptArg(val)}`;
    }
    // 2+ rows: separate by vertical offset (or KaTeX bottom-to-top DOM order: [0]=sub, [last]=sup)
    let subRow = rows[0];
    let supRow = rows[rows.length - 1];
    const top0 = parseEmStyle(subRow.style.top);
    const top1 = parseEmStyle(supRow.style.top);
    if (top0 !== null && top1 !== null && top0 < top1) {
      subRow = rows[rows.length - 1];
      supRow = rows[0];
    }
    const subVal = katexChildrenToLatex(subRow).trim();
    const supVal = katexChildrenToLatex(supRow).trim();
    return `${subVal ? '_' + wrapScriptArg(subVal) : ''}${supVal ? '^' + wrapScriptArg(supVal) : ''}`;
  }

  // Large Operators with upper/lower limits (\sum_{i=1}^N, \prod, \lim_{x \to 0})
  if (cls.contains('mop') && cls.contains('op-limits')) {
    const rows = getDirectVlistRows(node);
    if (rows.length >= 2) {
      const opIdx = rows.findIndex(r => Boolean(r.querySelector('.mop')));
      const resolvedOpIdx = opIdx >= 0 ? opIdx : Math.floor(rows.length / 2);
      const opRow = rows[resolvedOpIdx];
      const opLatex = katexChildrenToLatex(opRow).trim();
      const opTop = parseEmStyle(opRow.style.top);
      let subLatex = '';
      let supLatex = '';
      rows.forEach((r, idx) => {
        if (idx === resolvedOpIdx) return;
        const val = katexChildrenToLatex(r).trim();
        if (!val) return;
        const rTop = parseEmStyle(r.style.top);
        const isLower =
          rTop !== null && opTop !== null
            ? rTop > opTop
            : idx < resolvedOpIdx;
        if (isLower) subLatex = val;
        else supLatex = val;
      });
      return `${opLatex}${subLatex ? '_' + wrapScriptArg(subLatex) : ''}${supLatex ? '^' + wrapScriptArg(supLatex) : ''}`;
    }
  }

  // Single Operator (.mop without .op-limits)
  if (cls.contains('mop')) {
    // Check if `.mop` has child elements (like `\operatorname` or limits) or plain operator word/symbol
    const raw = stripInvisibleChars(node.textContent ?? '').trim();
    if (raw && !node.querySelector('.msupsub,.vlist-t')) {
      if (UNICODE_TO_LATEX[raw]) return UNICODE_TO_LATEX[raw];
      if (STANDARD_OPERATORS.has(raw)) return `\\${raw}`;
      if (/^[a-zA-Z]+$/.test(raw)) return `\\operatorname{${raw}}`;
    }
  }

  // Overline / Underline
  if (cls.contains('overline')) {
    const rows = getDirectVlistRows(node).filter(r => !r.querySelector('.overline-line'));
    const inner = rows.length ? katexChildrenToLatex(rows[0]).trim() : katexChildrenToLatex(node).trim();
    return inner ? `\\overline{${inner}}` : '';
  }
  if (cls.contains('underline')) {
    const rows = getDirectVlistRows(node).filter(r => !r.querySelector('.underline-line'));
    const inner = rows.length ? katexChildrenToLatex(rows[0]).trim() : katexChildrenToLatex(node).trim();
    return inner ? `\\underline{${inner}}` : '';
  }

  // Accents (\hat{y}, \tilde{x}, \vec{v}, \bar{h}, \dot{x})
  if (cls.contains('accent')) {
    const accentBody = node.querySelector('.accent-body');
    const glyph = stripInvisibleChars(accentBody?.textContent ?? '').trim();
    const hasWideSvg = Boolean(accentBody?.querySelector('svg'));
    let cmd = ACCENT_GLYPH_TO_CMD[glyph] ?? '';
    if (!cmd && hasWideSvg) {
      cmd = cls.contains('accent-full') ? '\\widehat' : '\\overrightarrow';
    }
    if (!cmd) cmd = '\\hat';
    const rows = getDirectVlistRows(node).filter(r => !r.querySelector('.accent-body'));
    const base = rows.length ? katexChildrenToLatex(rows[0]).trim() : '';
    if (base) return `${cmd}{${base}}`;
  }

  // Underbrace / Underscript (.munder)
  if (cls.contains('munder')) {
    const innerMunder = node.querySelector(':scope > .vlist-t .munder');
    const hasBrace = Boolean(node.querySelector('.brace-center,.brace-left'));
    if (hasBrace) {
      if (innerMunder) {
        const bodyRows = getDirectVlistRows(innerMunder).filter(r => !r.querySelector('.stretchy'));
        const body = bodyRows.length ? katexChildrenToLatex(bodyRows[bodyRows.length - 1]).trim() : '';
        const outerRows = getDirectVlistRows(node).filter(r => !r.contains(innerMunder));
        const sub = outerRows.length ? katexChildrenToLatex(outerRows[0]).trim() : '';
        return `\\underbrace{${body}}${sub ? `_{${sub}}` : ''}`;
      }
      const bodyRows = getDirectVlistRows(node).filter(r => !r.querySelector('.stretchy'));
      const body = bodyRows.length ? katexChildrenToLatex(bodyRows[bodyRows.length - 1]).trim() : '';
      return `\\underbrace{${body}}`;
    }
    const rows = getDirectVlistRows(node);
    if (rows.length >= 2) {
      const under = katexChildrenToLatex(rows[0]).trim();
      const base = katexChildrenToLatex(rows[rows.length - 1]).trim();
      return `\\underset{${under}}{${base}}`;
    }
  }

  // Overbrace / Overscript (.mover)
  if (cls.contains('mover')) {
    const innerMover = node.querySelector(':scope > .vlist-t .mover');
    const hasBrace = Boolean(node.querySelector('.brace-center,.brace-left'));
    if (hasBrace) {
      if (innerMover) {
        const bodyRows = getDirectVlistRows(innerMover).filter(r => !r.querySelector('.stretchy'));
        const body = bodyRows.length ? katexChildrenToLatex(bodyRows[0]).trim() : '';
        const outerRows = getDirectVlistRows(node).filter(r => !r.contains(innerMover));
        const sup = outerRows.length ? katexChildrenToLatex(outerRows[outerRows.length - 1]).trim() : '';
        return `\\overbrace{${body}}${sup ? `^{${sup}}` : ''}`;
      }
      const bodyRows = getDirectVlistRows(node).filter(r => !r.querySelector('.stretchy'));
      const body = bodyRows.length ? katexChildrenToLatex(bodyRows[0]).trim() : '';
      return `\\overbrace{${body}}`;
    }
    const rows = getDirectVlistRows(node);
    if (rows.length >= 2) {
      const base = katexChildrenToLatex(rows[0]).trim();
      const over = katexChildrenToLatex(rows[rows.length - 1]).trim();
      return `\\overset{${over}}{${base}}`;
    }
  }

  // Matrices / Cases / Left-Right Delimiters (.minner or .mtable)
  if (cls.contains('minner')) {
    const mtable = node.querySelector(':scope > .mord > .mtable, :scope > .mtable');
    const openEl = node.querySelector(':scope > .mopen');
    const closeEl = node.querySelector(':scope > .mclose');
    if (mtable) {
      const openChar = stripInvisibleChars(openEl?.textContent ?? '').trim();
      const closeIsNull = Boolean(closeEl?.classList.contains('nulldelimiter'));
      const closeChar = closeIsNull ? '' : stripInvisibleChars(closeEl?.textContent ?? '').trim();
      let env = 'matrix';
      if (openChar === '{' && closeIsNull) env = 'cases';
      else if (openChar === '[' && closeChar === ']') env = 'bmatrix';
      else if (openChar === '(' && closeChar === ')') env = 'pmatrix';
      else if (openChar === '{' && closeChar === '}') env = 'Bmatrix';
      else if (openChar === '|' && closeChar === '|') env = 'vmatrix';
      else if ((openChar === '‖' || openChar === '∥') && (closeChar === '‖' || closeChar === '∥')) env = 'Vmatrix';
      return reconstructMtableLatex(mtable, env);
    }
    if (openEl?.classList.contains('delimcenter') || closeEl?.classList.contains('delimcenter')) {
      const children = Array.from(node.children);
      let inner = '';
      for (const ch of children) {
        if (ch === openEl) {
          const d = ch.classList.contains('nulldelimiter') ? '.' : mapDelimiterLatex(ch.textContent ?? '');
          inner = joinLatex(inner, `\\left${d}`);
        } else if (ch === closeEl) {
          const d = ch.classList.contains('nulldelimiter') ? '.' : mapDelimiterLatex(ch.textContent ?? '');
          inner = joinLatex(inner, `\\right${d}`);
        } else {
          inner = joinLatex(inner, katexNodeToLatex(ch));
        }
      }
      return inner;
    }
  }

  if (cls.contains('mtable')) {
    return reconstructMtableLatex(node, 'matrix');
  }

  // Sized delimiters (\big, \Big, \bigg, \Bigg)
  if (cls.contains('delimsizing')) {
    const delim = mapDelimiterLatex(node.textContent ?? '');
    if (!delim || delim === '.') return '';
    if (cls.contains('size1')) return `\\big${delim}`;
    if (cls.contains('size2')) return `\\Big${delim}`;
    if (cls.contains('size3')) return `\\bigg${delim}`;
    if (cls.contains('size4')) return `\\Bigg${delim}`;
    return delim;
  }

  // Font styles (\mathcal, \mathbb, \mathbf, \mathtt, \mathsf)
  if (cls.contains('mathcal')) {
    const inner = katexChildrenToLatex(node).trim();
    return inner ? `\\mathcal{${inner}}` : '';
  }
  if (cls.contains('mathbb')) {
    const inner = katexChildrenToLatex(node).trim();
    return inner ? `\\mathbb{${inner}}` : '';
  }
  if (cls.contains('mathbf') || cls.contains('boldsymbol')) {
    const inner = katexChildrenToLatex(node).trim();
    return inner ? `\\mathbf{${inner}}` : '';
  }
  if (cls.contains('mathtt')) {
    const inner = katexChildrenToLatex(node).trim();
    return inner ? `\\mathtt{${inner}}` : '';
  }
  if (cls.contains('mathsf')) {
    const inner = katexChildrenToLatex(node).trim();
    return inner ? `\\mathsf{${inner}}` : '';
  }

  return katexChildrenToLatex(node);
}

function reconstructMtableLatex(mtable: Element, env: string): string {
  const cols = Array.from(mtable.children).filter(c =>
    /\bcol-align-/.test(c.className || '')
  );
  if (!cols.length) return '';
  const colCells: string[][] = cols.map(col => {
    const rows = getDirectVlistRows(col);
    // Sort rows top-to-bottom (most negative `top` first)
    const indexed = rows.map((r, idx) => ({ r, idx, top: parseEmStyle(r.style.top) }));
    if (indexed.every(x => x.top !== null)) {
      indexed.sort((a, b) => a.top! - b.top!);
    }
    return indexed.map(x => katexChildrenToLatex(x.r).trim());
  });
  const rowCount = Math.max(...colCells.map(c => c.length));
  const rowStrings: string[] = [];
  for (let r = 0; r < rowCount; r++) {
    const cells = colCells.map(c => c[r] ?? '');
    // Trim trailing empty cells in cases/rows
    while (cells.length > 1 && !cells[cells.length - 1]) cells.pop();
    rowStrings.push(cells.join(' & '));
  }
  return `\\begin{${env}} ${rowStrings.join(' \\\\ ')} \\end{${env}}`;
}

// ---- Standard MathML (<math>) -> LaTeX Reconstructor ----

function mathmlChildrenToLatex(el: Element): string {
  let acc = '';
  for (const child of Array.from(el.children)) {
    acc = joinLatex(acc, mathmlElementToLatex(child));
  }
  return acc;
}

function mathmlElementToLatex(el: Element): string {
  const tag = el.tagName.toLowerCase().replace(/^m:/, '');
  if (tag === 'annotation' || tag === 'annotation-xml') return '';
  if (tag === 'math' || tag === 'mrow' || tag === 'mstyle' || tag === 'mpadded' || tag === 'mphantom') {
    return mathmlChildrenToLatex(el);
  }
  if (tag === 'semantics') {
    const first = el.children[0];
    return first ? mathmlElementToLatex(first) : '';
  }
  if (tag === 'mtext') {
    const raw = stripInvisibleChars(el.textContent ?? '');
    return raw ? `\\text{${convertMathCharsToLatex(raw, true)}}` : '';
  }
  if (tag === 'mi' || tag === 'mn' || tag === 'mo' || tag === 'ms') {
    const raw = stripInvisibleChars(el.textContent ?? '').trim();
    if (!raw) return '';
    if (tag === 'mi' && raw.length > 1 && STANDARD_OPERATORS.has(raw)) {
      return `\\${raw}`;
    }
    return convertMathCharsToLatex(raw);
  }
  if (tag === 'mfrac') {
    const [num, den] = Array.from(el.children);
    if (num && den) {
      return `\\frac{${mathmlElementToLatex(num).trim()}}{${mathmlElementToLatex(den).trim()}}`;
    }
  }
  if (tag === 'msqrt') {
    return `\\sqrt{${mathmlChildrenToLatex(el).trim()}}`;
  }
  if (tag === 'mroot') {
    const [base, index] = Array.from(el.children);
    if (base && index) {
      return `\\sqrt[${mathmlElementToLatex(index).trim()}]{${mathmlElementToLatex(base).trim()}}`;
    }
  }
  if (tag === 'msub') {
    const [base, sub] = Array.from(el.children);
    if (base && sub) {
      return `${mathmlElementToLatex(base)}${'_' + wrapScriptArg(mathmlElementToLatex(sub))}`;
    }
  }
  if (tag === 'msup') {
    const [base, sup] = Array.from(el.children);
    if (base && sup) {
      return `${mathmlElementToLatex(base)}${'^' + wrapScriptArg(mathmlElementToLatex(sup))}`;
    }
  }
  if (tag === 'msubsup' || tag === 'munderover') {
    const [base, sub, sup] = Array.from(el.children);
    if (base && sub && sup) {
      return `${mathmlElementToLatex(base)}_${wrapScriptArg(mathmlElementToLatex(sub))}^${wrapScriptArg(mathmlElementToLatex(sup))}`;
    }
  }
  if (tag === 'munder') {
    const [base, under] = Array.from(el.children);
    if (base && under) {
      const bStr = mathmlElementToLatex(base).trim();
      const uRaw = stripInvisibleChars(under.textContent ?? '').trim();
      if (uRaw === '⏟' || uRaw === '\u23df') return `\\underbrace{${bStr}}`;
      if (bStr.startsWith('\\underbrace{')) return `${bStr}_{${mathmlElementToLatex(under).trim()}}`;
      if (/^\\(?:sum|prod|lim|max|min|sup|inf)\b/.test(bStr)) {
        return `${bStr}_${wrapScriptArg(mathmlElementToLatex(under))}`;
      }
      return `\\underset{${mathmlElementToLatex(under).trim()}}{${bStr}}`;
    }
  }
  if (tag === 'mover') {
    const [base, over] = Array.from(el.children);
    if (base && over) {
      const bStr = mathmlElementToLatex(base).trim();
      const oRaw = stripInvisibleChars(over.textContent ?? '').trim();
      if (oRaw === '⏞' || oRaw === '\u23de') return `\\overbrace{${bStr}}`;
      if (bStr.startsWith('\\overbrace{')) return `${bStr}^{${mathmlElementToLatex(over).trim()}}`;
      const accent = ACCENT_GLYPH_TO_CMD[oRaw];
      if (accent) return `${accent}{${bStr}}`;
      if (/^\\(?:sum|prod|int)\b/.test(bStr)) {
        return `${bStr}^${wrapScriptArg(mathmlElementToLatex(over))}`;
      }
      return `\\overset{${mathmlElementToLatex(over).trim()}}{${bStr}}`;
    }
  }
  if (tag === 'mfenced') {
    const open = mapDelimiterLatex(el.getAttribute('open') ?? '(');
    const close = mapDelimiterLatex(el.getAttribute('close') ?? ')');
    const sep = el.getAttribute('separators') ?? ',';
    const items = Array.from(el.children).map(c => mathmlElementToLatex(c).trim());
    return `${open === '.' ? '' : open}${items.join(sep[0] ?? ',')}${close === '.' ? '' : close}`;
  }
  if (tag === 'mtable') {
    const rows = Array.from(el.querySelectorAll(':scope > mtr, :scope > mlabeledtr')).map(tr =>
      Array.from(tr.querySelectorAll(':scope > mtd'))
        .map(td => mathmlChildrenToLatex(td).trim())
        .join(' & ')
    );
    return `\\begin{matrix} ${rows.join(' \\\\ ')} \\end{matrix}`;
  }
  return stripInvisibleChars(el.textContent ?? '');
}

/**
 * Validates and repairs (e.g. unbalanced `\left` / `\right` from partial drag-selection)
 * reconstructed LaTeX so KaTeX renders it cleanly.
 */
export function finalizeReconstructedLatex(rawLatex: string): string | null {
  const trimmed = rawLatex.trim();
  if (!trimmed) return null;
  try {
    katex.renderToString(trimmed, { throwOnError: true });
    return trimmed;
  } catch {
    // Partial selection inside `\left( ... \right)` may have an unmatched `\left` or `\right`
    const strippedDelims = trimmed
      .replace(/\\(?:left|right|big|Big|bigg|Bigg)\s*(\.|\\\{|\\\}|\\langle|\\rangle|\\lfloor|\\rfloor|\\lceil|\\rceil|[()[\]|])/g, (_, d: string) =>
        d === '.' ? '' : d
      )
      .trim();
    if (!strippedDelims) return null;
    try {
      katex.renderToString(strippedDelims, { throwOnError: true });
      return strippedDelims;
    } catch {
      return null;
    }
  }
}

export function reconstructLatexFromKatexHtml(container: Element): string | null {
  const root = container.matches('.katex-html')
    ? container
    : container.querySelector('.katex-html') ?? container;
  const raw = katexChildrenToLatex(root);
  return finalizeReconstructedLatex(raw);
}

export function reconstructLatexFromMathML(mathEl: Element): string | null {
  const raw = mathmlElementToLatex(mathEl);
  return finalizeReconstructedLatex(raw);
}

export function isOrphanedKatexSpan(el: Element): boolean {
  if (el.tagName !== 'SPAN') return false;
  const cls = el.classList;
  if (cls.contains('base')) {
    return Boolean(
      el.querySelector(
        '.strut,.mord,.mop,.mrel,.mbin,.mopen,.mclose,.mpunct,.mfrac,.sqrt,.msupsub,.minner'
      )
    );
  }
  if (
    cls.contains('mord') ||
    cls.contains('mfrac') ||
    cls.contains('sqrt') ||
    cls.contains('mop') ||
    cls.contains('minner')
  ) {
    return Boolean(
      el.querySelector('.msupsub,.vlist-t,.pstrut,.frac-line,.delimcenter,.mtable,.mathnormal')
    );
  }
  return false;
}
