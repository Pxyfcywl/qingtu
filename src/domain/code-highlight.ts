import { common, createLowlight } from 'lowlight';
import type { Root } from 'hast';

export const lowlight = createLowlight(common);

const READ_AUTO_DETECT_SUBSET = [
  'python',
  'javascript',
  'typescript',
  'json',
  'bash',
  'xml',
  'sql',
  'yaml',
  'cpp',
  'java',
];

const MAX_AUTO_DETECT_SAMPLE = 1200;
export const MAX_READ_HIGHLIGHT_CHARS = 24_000;
const MAX_CODE_TREE_CACHE = 192;
const codeTreeCache = new Map<string, Root>();

function plainRoot(code: string): Root {
  return { type: 'root', children: code ? [{ type: 'text', value: code }] : [] };
}

function cacheKey(code: string, language?: string): string {
  const lang = (language ?? '').trim().toLowerCase();
  if (code.length <= 4096) return `${lang}\0${code}`;
  let h1 = 2166136261 >>> 0;
  let h2 = 0x9e3779b9 >>> 0;
  const step = Math.max(1, Math.floor(code.length / 512));
  for (let i = 0; i < code.length; i += step) {
    const ch = code.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 16777619) >>> 0;
    h2 = (Math.imul(h2 + ch, 2246822519) ^ (h1 >>> 13)) >>> 0;
  }
  return `${lang}\0${code.length}:${h1.toString(36)}:${h2.toString(36)}:${code.slice(0, 64)}:${code.slice(-64)}`;
}

export function codeTree(code: string, language?: string): Root {
  if (!code) return plainRoot('');
  if (code.length > MAX_READ_HIGHLIGHT_CHARS) return plainRoot(code);

  const key = cacheKey(code, language);
  const cached = codeTreeCache.get(key);
  if (cached) {
    codeTreeCache.delete(key);
    codeTreeCache.set(key, cached);
    return cached;
  }

  let result: Root;
  try {
    const lang = (language ?? '').trim();
    if (lang && lowlight.registered(lang)) {
      result = lowlight.highlight(lang, code);
    } else if (code.length <= MAX_AUTO_DETECT_SAMPLE) {
      result = lowlight.highlightAuto(code, { subset: READ_AUTO_DETECT_SUBSET });
    } else {
      const detected = lowlight.highlightAuto(code.slice(0, MAX_AUTO_DETECT_SAMPLE), {
        subset: READ_AUTO_DETECT_SUBSET,
      }).data?.language;
      result =
        detected && lowlight.registered(detected)
          ? lowlight.highlight(detected, code)
          : plainRoot(code);
    }
  } catch {
    result = plainRoot(code);
  }

  if (codeTreeCache.size >= MAX_CODE_TREE_CACHE) {
    const oldest = codeTreeCache.keys().next().value;
    if (oldest !== undefined) codeTreeCache.delete(oldest);
  }
  codeTreeCache.set(key, result);
  return result;
}
