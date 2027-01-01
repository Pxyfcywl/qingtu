// Structured code (JSON / JSONL / Python dict-list) pretty-print & single-line compacting,
// external webpage language-header badge detection, and internal code-copy tracking.

export const POPULAR_CODE_LANGUAGES: readonly { value: string; label: string }[] = [
  { value: '', label: '自动识别' },
  { value: 'text', label: 'text (纯文本)' },
  { value: 'json', label: 'json' },
  { value: 'python', label: 'python' },
  { value: 'bash', label: 'bash / shell' },
  { value: 'javascript', label: 'javascript' },
  { value: 'typescript', label: 'typescript' },
  { value: 'sql', label: 'sql' },
  { value: 'yaml', label: 'yaml' },
  { value: 'cpp', label: 'c++' },
  { value: 'c', label: 'c' },
  { value: 'rust', label: 'rust' },
  { value: 'go', label: 'go' },
  { value: 'java', label: 'java' },
  { value: 'html', label: 'html' },
  { value: 'css', label: 'css' },
  { value: 'markdown', label: 'markdown' },
  { value: 'diff', label: 'diff' },
  { value: 'xml', label: 'xml' },
  { value: 'mermaid', label: 'Mermaid 图表' },
  { value: 'html-widget', label: 'HTML 交互组件' },
];

const KNOWN_LANGUAGE_ALIASES: Record<string, string> = {
  text: 'text',
  plaintext: 'text',
  'plain text': 'text',
  txt: 'text',
  output: 'text',
  console: 'bash',
  shell: 'bash',
  sh: 'bash',
  zsh: 'bash',
  bash: 'bash',
  terminal: 'bash',
  json: 'json',
  jsonl: 'json',
  ndjson: 'json',
  json5: 'json',
  python: 'python',
  py: 'python',
  python3: 'python',
  javascript: 'javascript',
  js: 'javascript',
  jsx: 'javascript',
  typescript: 'typescript',
  ts: 'typescript',
  tsx: 'typescript',
  html: 'html',
  htm: 'html',
  xml: 'xml',
  svg: 'xml',
  css: 'css',
  scss: 'scss',
  less: 'less',
  sql: 'sql',
  yaml: 'yaml',
  yml: 'yaml',
  toml: 'ini',
  ini: 'ini',
  c: 'c',
  cpp: 'cpp',
  'c++': 'cpp',
  cc: 'cpp',
  cxx: 'cpp',
  cuda: 'cpp',
  cu: 'cpp',
  'c#': 'csharp',
  csharp: 'csharp',
  cs: 'csharp',
  java: 'java',
  kotlin: 'kotlin',
  kt: 'kotlin',
  swift: 'swift',
  go: 'go',
  golang: 'go',
  rust: 'rust',
  rs: 'rust',
  ruby: 'ruby',
  rb: 'ruby',
  php: 'php',
  r: 'r',
  lua: 'lua',
  perl: 'perl',
  markdown: 'markdown',
  md: 'markdown',
  diff: 'diff',
  patch: 'diff',
  dockerfile: 'dockerfile',
  docker: 'dockerfile',
  makefile: 'makefile',
  cmake: 'cmake',
  latex: 'latex',
  tex: 'latex',
  mermaid: 'mermaid',
  'html-widget': 'html-widget',
  widget: 'html-widget',
};

/**
 * Checks whether a short header/badge string from a copied webpage code block
 * (e.g. `"text"`, `"Plain text"`, `"python\n复制代码"`, `"json Copy code"`) is
 * purely a language header bar rather than actual code.
 * Returns the canonical language id (e.g. `"text"`, `"python"`, `"json"`), or `null`.
 */
export function parseStandaloneLanguageHeader(raw: string): string | null {
  const cleaned = raw
    .replace(/\u00a0/g, ' ')
    .replace(/\b(?:copy(?:\s+code)?|copied!?)\b/gi, ' ')
    .replace(/(?:复制代码|已复制|复制|运行代码|运行|收起|展开)/g, ' ')
    .trim()
    .toLowerCase();
  if (!cleaned || cleaned.length > 24 || /[\n\r{};=()[\]<>]/.test(cleaned)) {
    return null;
  }
  return KNOWN_LANGUAGE_ALIASES[cleaned] ?? null;
}

// ---- Internal Code-Block Plain-Text Copy Memory ----
// Tracks text copied from INSIDE a code block (via ⌘C or the block's "复制" button)
// so pasting it into normal paragraphs/lists inserts plain text rather than a new codeBlock!

let lastInternalCodeCopy: { normalized: string; at: number } | null = null;

export function recordInternalCodeCopy(text: string): void {
  const normalized = text.replace(/\r\n?/g, '\n');
  if (!normalized) return;
  lastInternalCodeCopy = { normalized, at: Date.now() };
}

export function isRecentInternalCodeCopy(text: string): boolean {
  if (!lastInternalCodeCopy) return false;
  // Valid for 15 minutes or until clipboard text changes to something else
  if (Date.now() - lastInternalCodeCopy.at > 15 * 60 * 1000) {
    lastInternalCodeCopy = null;
    return false;
  }
  return text.replace(/\r\n?/g, '\n') === lastInternalCodeCopy.normalized;
}

export function clearInternalCodeCopyForTests(): void {
  lastInternalCodeCopy = null;
}

// ---- Structured Data (JSON / JSONL / Python dict & list) Formatter ----

const MAX_FORMATTABLE_LENGTH = 160_000;

function formatReadableSingleLineJson(value: unknown): string {
  // Produces Python `json.dumps(..., ensure_ascii=False)` style readable single-line
  // with space after `:` and `,` outside string literals: `{"id": 0, "role": "user"}`
  const raw = JSON.stringify(value);
  let out = '';
  let inStr = false;
  let esc = false;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    out += ch;
    if (esc) {
      esc = false;
      continue;
    }
    if (ch === '\\' && inStr) {
      esc = true;
      continue;
    }
    if (ch === '"') {
      inStr = !inStr;
      continue;
    }
    if (!inStr && (ch === ':' || ch === ',')) {
      out += ' ';
    }
  }
  return out;
}

/**
 * Splits a multi-record JSONL / concatenated top-level `{...}\n{...}` string into
 * individual top-level records if every non-empty chunk parses as a JSON object/array.
 */
function tryParseJsonOrJsonl(trimmed: string): { kind: 'single'; value: unknown } | { kind: 'jsonl'; values: unknown[] } | null {
  const first = trimmed[0];
  const last = trimmed[trimmed.length - 1];
  if ((first !== '{' && first !== '[') || (last !== '}' && last !== ']')) {
    return null;
  }
  try {
    const parsed = JSON.parse(trimmed);
    if (parsed && typeof parsed === 'object') {
      return { kind: 'single', value: parsed };
    }
  } catch {
    // Fall through to multi-record JSONL check
  }

  // Check multi-record JSONL (or multiple pretty-printed top-level JSON objects)
  const records: unknown[] = [];
  let depth = 0;
  let inStr = false;
  let esc = false;
  let start = -1;
  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i];
    if (start < 0) {
      if (/\s/.test(ch)) continue;
      if (ch !== '{' && ch !== '[') return null;
      start = i;
    }
    if (esc) {
      esc = false;
      continue;
    }
    if (ch === '\\' && inStr) {
      esc = true;
      continue;
    }
    if (ch === '"') {
      inStr = !inStr;
      continue;
    }
    if (!inStr) {
      if (ch === '{' || ch === '[') depth += 1;
      else if (ch === '}' || ch === ']') {
        depth -= 1;
        if (depth < 0) return null;
        if (depth === 0) {
          const slice = trimmed.slice(start, i + 1);
          try {
            const val = JSON.parse(slice);
            if (!val || typeof val !== 'object') return null;
            records.push(val);
          } catch {
            return null;
          }
          start = -1;
        }
      }
    }
  }
  if (depth !== 0 || start >= 0 || records.length < 2) return null;
  return { kind: 'jsonl', values: records };
}

/**
 * Checks if a `{...}` or `[...]` snippet is a balanced Python-style dict/list literal
 * (supporting single-quoted strings `'...'`, `True`, `False`, `None`, tuples, trailing commas).
 */
function isBalancedPythonLiteral(trimmed: string): boolean {
  const first = trimmed[0];
  const last = trimmed[trimmed.length - 1];
  if ((first !== '{' && first !== '[') || (last !== '}' && last !== ']')) return false;
  // Reject code blocks containing statements (`def `, `class `, `import `, semicolons outside strings)
  const stack: string[] = [];
  let quote: '"' | "'" | null = null;
  let esc = false;
  let hasColonOrComma = false;

  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i];
    if (esc) {
      esc = false;
      continue;
    }
    if (quote) {
      if (ch === '\\') esc = true;
      else if (ch === quote) quote = null;
      else if (ch === '\n' || ch === '\r') return false;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === '#') return false; // Comments cannot be losslessly compacted onto 1 line
    if (ch === ';') return false;
    if (ch === ':' || ch === ',') hasColonOrComma = true;
    if (ch === '{' || ch === '[' || ch === '(') {
      stack.push(ch);
    } else if (ch === '}' || ch === ']' || ch === ')') {
      const open = stack.pop();
      if (
        (ch === '}' && open !== '{') ||
        (ch === ']' && open !== '[') ||
        (ch === ')' && open !== '(')
      ) {
        return false;
      }
      // Must be a single top-level container (unless handled by JSONL above)
      if (stack.length === 0 && i < trimmed.length - 1) {
        return false;
      }
    }
  }
  return quote === null && stack.length === 0 && hasColonOrComma;
}

function formatPythonLiteral(trimmed: string, pretty: boolean): string {
  let out = '';
  let depth = 0;
  let quote: '"' | "'" | null = null;
  let esc = false;

  const nextNonSpace = (from: number): string => {
    for (let j = from; j < trimmed.length; j++) {
      if (!/\s/.test(trimmed[j])) return trimmed[j];
    }
    return '';
  };

  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i];
    if (esc) {
      out += ch;
      esc = false;
      continue;
    }
    if (quote) {
      out += ch;
      if (ch === '\\') esc = true;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      out += ch;
      continue;
    }
    if (/\s/.test(ch)) {
      continue;
    }
    if (ch === '{' || ch === '[' || ch === '(') {
      const nxt = nextNonSpace(i + 1);
      const closeMatch = ch === '{' ? '}' : ch === '[' ? ']' : ')';
      out += ch;
      if (pretty && nxt !== closeMatch) {
        depth += 1;
        out += '\n' + '  '.repeat(depth);
      } else if (!pretty) {
        depth += 1;
      } else {
        depth += 1;
      }
      continue;
    }
    if (ch === '}' || ch === ']' || ch === ')') {
      const prevChar = out[out.length - 1];
      depth = Math.max(0, depth - 1);
      if (pretty && prevChar !== '{' && prevChar !== '[' && prevChar !== '(') {
        out += '\n' + '  '.repeat(depth) + ch;
      } else {
        out += ch;
      }
      continue;
    }
    if (ch === ',') {
      const nxt = nextNonSpace(i + 1);
      // Skip trailing comma right before closing bracket when compacting, or indent next item when pretty
      if (nxt === '}' || nxt === ']' || nxt === ')') {
        continue;
      }
      if (pretty) {
        out += ',\n' + '  '.repeat(depth);
      } else {
        out += ', ';
      }
      continue;
    }
    if (ch === ':') {
      out += ': ';
      continue;
    }
    out += ch;
  }
  return out;
}

export function canFormatStructuredCode(code: string): boolean {
  if (!code || code.length > MAX_FORMATTABLE_LENGTH) return false;
  const trimmed = code.trim();
  if (trimmed.length < 4) return false;
  const first = trimmed[0];
  if (first !== '{' && first !== '[') return false;
  if (tryParseJsonOrJsonl(trimmed)) return true;
  return isBalancedPythonLiteral(trimmed);
}

export function isStructuredCodePretty(code: string): boolean {
  const trimmed = code.trim();
  if (!trimmed.includes('\n')) return false;
  return /\n {2,}\S/.test(trimmed);
}

export function prettyFormatStructuredCode(code: string): string | null {
  if (!code || code.length > MAX_FORMATTABLE_LENGTH) return null;
  const trimmed = code.trim();
  const jsonParsed = tryParseJsonOrJsonl(trimmed);
  if (jsonParsed) {
    if (jsonParsed.kind === 'single') {
      return JSON.stringify(jsonParsed.value, null, 2);
    }
    return jsonParsed.values.map(v => JSON.stringify(v, null, 2)).join('\n');
  }
  if (isBalancedPythonLiteral(trimmed)) {
    return formatPythonLiteral(trimmed, true);
  }
  return null;
}

export function compactStructuredCode(code: string): string | null {
  if (!code || code.length > MAX_FORMATTABLE_LENGTH) return null;
  const trimmed = code.trim();
  const jsonParsed = tryParseJsonOrJsonl(trimmed);
  if (jsonParsed) {
    if (jsonParsed.kind === 'single') {
      return formatReadableSingleLineJson(jsonParsed.value);
    }
    return jsonParsed.values.map(v => formatReadableSingleLineJson(v)).join('\n');
  }
  if (isBalancedPythonLiteral(trimmed)) {
    return formatPythonLiteral(trimmed, false);
  }
  return null;
}
