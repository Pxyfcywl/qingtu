import katex from 'katex';

export interface LatexAutoCorrectResult {
  text: string;
  corrected: boolean;
}

export interface LatexPreviewEvaluation {
  valid: boolean;
  html?: string;
  errorMessage?: string;
}

const TEXT_CMD_RE = /[\\、](?:text(?:rm|sf|tt|bf|it|normal)?|mbox|hbox)\s*[{｛]/g;

/**
 * Locate brace-balanced `\text{...}` (and `\mbox{...}`, etc.) spans so prose punctuation
 * inside Chinese labels like `\text{第一轮被拒、重采样}` is never altered.
 */
export function findLatexTextSpans(source: string): [number, number][] {
  const spans: [number, number][] = [];
  TEXT_CMD_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = TEXT_CMD_RE.exec(source)) !== null) {
    const openBrace = match.index + match[0].length - 1;
    let depth = 1;
    let i = openBrace + 1;
    while (i < source.length && depth > 0) {
      if (source[i] === '\\') {
        i += 2;
        continue;
      }
      if (source[i] === '{' || source[i] === '｛') depth++;
      else if (source[i] === '}' || source[i] === '｝') depth--;
      i++;
    }
    spans.push([openBrace + 1, Math.max(openBrace + 1, i - 1)]);
  }
  return spans;
}

function isInsideSpans(index: number, spans: [number, number][]): boolean {
  for (const [start, end] of spans) {
    if (index >= start && index < end) return true;
  }
  return false;
}

/**
 * 1:1 length-preserving adaptive auto-correction for common Chinese IME mistakes in LaTeX:
 * - `、frac` -> `\frac`, `、cdot` -> `\cdot`, `、、` -> `\\`, `、!` -> `\!` (outside `\text{...}`)
 * - `｛` -> `{`, `｝` -> `}` (outside `\text{...}`)
 * Because every replacement is 1 UTF-16 code unit -> 1 UTF-16 code unit, textarea caret positions never jump.
 */
export function autoCorrectLatexInput(raw: string): LatexAutoCorrectResult {
  if (!/[、｛｝]/.test(raw)) return { text: raw, corrected: false };
  const spans = findLatexTextSpans(raw);
  let out = '';
  let corrected = false;

  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (!isInsideSpans(i, spans)) {
      if (ch === '｛') {
        out += '{';
        corrected = true;
        continue;
      }
      if (ch === '｝') {
        out += '}';
        corrected = true;
        continue;
      }
      if (ch === '、') {
        const next = raw[i + 1] ?? '';
        const prev = i > 0 ? out[i - 1] : '';
        if (prev === '\\' || next === '、' || /^[a-zA-Z,!;:{}[\]() %]$/.test(next)) {
          out += '\\';
          corrected = true;
          continue;
        }
      }
    }
    out += ch;
  }
  return { text: out, corrected };
}

function formatFriendlyKatexError(rawMessage: string): string {
  const undefinedCmd = /Undefined control sequence:\s*(\\[a-zA-Z]+)/.exec(rawMessage);
  if (undefinedCmd) {
    const cmd = undefinedCmd[1];
    const suggestions: Record<string, string> = {
      '\\frca': '\\frac',
      '\\farc': '\\frac',
      '\\sqtr': '\\sqrt',
      '\\srqt': '\\sqrt',
      '\\alhpa': '\\alpha',
      '\\lamda': '\\lambda',
      '\\undebrace': '\\underbrace',
      '\\overbarce': '\\overbrace',
      '\\infity': '\\infty',
      '\\aprox': '\\approx',
      '\\propt': '\\propto',
    };
    const hint = suggestions[cmd];
    return hint ? `未识别指令 ${cmd}（是否想写 ${hint} ？）` : `未识别或未写完的指令 ${cmd}`;
  }
  const expectedGroup = /Expected group after '([^']+)'/.exec(rawMessage);
  if (expectedGroup) {
    return `${expectedGroup[1]} 后需补全 { } 参数`;
  }
  if (/Expected '\}', got 'EOF'/.test(rawMessage) || /Expected 'EOF', got '\}'/.test(rawMessage)) {
    return '花括号 { } 尚未配对闭合';
  }
  if (/Missing \\right/.test(rawMessage) || /Extra \\right/.test(rawMessage)) {
    return '\\left 与 \\right 括号尚未配对';
  }
  if (/Double superscript/.test(rawMessage)) {
    return '存在连续上标，请用 { } 分组';
  }
  if (/Double subscript/.test(rawMessage)) {
    return '存在连续下标，请用 { } 分组';
  }
  return rawMessage.replace(/^KaTeX parse error:\s*/i, '').split('\n')[0].slice(0, 64);
}

/**
 * Validates and renders LaTeX strictly enough to freeze the preview whenever the user is
 * mid-command (e.g. `\f`, `\frac`, `、` pending backslash, unmatched `{`, or unknown `\cmd`),
 * while allowing Chinese characters in subscripts/labels (`strict: 'ignore'`).
 */
export function evaluateLatexPreview(latex: string, displayMode: boolean): LatexPreviewEvaluation {
  const trimmed = latex.trim();
  if (!trimmed) {
    return { valid: false, errorMessage: '请输入 LaTeX 公式' };
  }

  const spans = findLatexTextSpans(latex);
  for (let i = 0; i < latex.length; i++) {
    if (latex[i] === '、' && !isInsideSpans(i, spans)) {
      return {
        valid: false,
        errorMessage: '检测到中文顿号 "、"，继续输入字母会自动转为 "\\"',
      };
    }
  }

  if (/\\[a-zA-Z]*$/.test(trimmed)) {
    // Allow complete parameterless symbols like `\alpha` or `\cdot` if KaTeX accepts them,
    // while incomplete commands like `\` at very end fail cleanly below.
    if (trimmed.endsWith('\\')) {
      return { valid: false, errorMessage: '反斜杠后请继续输入指令名' };
    }
  }

  try {
    const html = katex.renderToString(latex, {
      displayMode,
      throwOnError: true,
      trust: false,
      maxExpand: 500,
      maxSize: 20,
      strict: 'ignore',
    });
    return { valid: true, html };
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    return { valid: false, errorMessage: formatFriendlyKatexError(msg) };
  }
}
