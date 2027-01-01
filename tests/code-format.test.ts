import { afterEach, describe, expect, it } from 'vitest';
import {
  canFormatStructuredCode,
  clearInternalCodeCopyForTests,
  compactStructuredCode,
  isRecentInternalCodeCopy,
  isStructuredCodePretty,
  parseStandaloneLanguageHeader,
  prettyFormatStructuredCode,
  recordInternalCodeCopy,
} from '../src/domain/code-format';
import { markdownPaste } from '../src/domain/markdown-paste';

describe('code-format & external code-block paste normalization', () => {
  afterEach(() => {
    clearInternalCodeCopyForTests();
  });

  it('pretty-prints and compacts single-line JSON, JSONL, and Python dict literals', () => {
    const sample =
      '{"id": 0, "conversations": [{"role": "user", "content": "1+1等于几？"}, {"role": "assistant", "content": "等于2。"}]}';
    expect(canFormatStructuredCode(sample)).toBe(true);
    expect(isStructuredCodePretty(sample)).toBe(false);

    const pretty = prettyFormatStructuredCode(sample)!;
    expect(pretty).toContain('\n  "id": 0,\n  "conversations": [\n    {\n      "role": "user"');
    expect(isStructuredCodePretty(pretty)).toBe(true);

    const compacted = compactStructuredCode(pretty)!;
    expect(compacted).toBe(sample);
    expect(isStructuredCodePretty(compacted)).toBe(false);

    // Multi-record JSONL
    const jsonl = '{"id": 0, "score": 0.91}\n{"id": 1, "score": 0.95}';
    expect(canFormatStructuredCode(jsonl)).toBe(true);
    const prettyJsonl = prettyFormatStructuredCode(jsonl)!;
    expect(prettyJsonl).toContain('{\n  "id": 0,\n  "score": 0.91\n}\n{\n  "id": 1,\n  "score": 0.95\n}');
    expect(compactStructuredCode(prettyJsonl)).toBe(jsonl);

    // Python dict literal with single quotes / True / None
    const pyDict = "{'id': 0, 'ok': True, 'meta': None, 'tags': ['sft', 'rl']}";
    expect(canFormatStructuredCode(pyDict)).toBe(true);
    const prettyPy = prettyFormatStructuredCode(pyDict)!;
    expect(prettyPy).toContain("{\n  'id': 0,\n  'ok': True,");
    expect(compactStructuredCode(prettyPy)).toBe(pyDict);

    // Non-data functions/scripts should not show structured data formatter
    expect(canFormatStructuredCode('def train(x):\n    return {"loss": 0.1}')).toBe(false);
  });

  it('recognizes standalone webpage language header badges without matching real code', () => {
    expect(parseStandaloneLanguageHeader('text')).toBe('text');
    expect(parseStandaloneLanguageHeader('Plain text')).toBe('text');
    expect(parseStandaloneLanguageHeader('python\n复制代码')).toBe('python');
    expect(parseStandaloneLanguageHeader('json Copy code')).toBe('json');
    expect(parseStandaloneLanguageHeader('c++ 已复制')).toBe('cpp');
    expect(parseStandaloneLanguageHeader('const text = 1;')).toBeNull();
    expect(parseStandaloneLanguageHeader('{"id": 0}')).toBeNull();
  });

  it('reunites detached language headers with code bodies during plain-text / Markdown paste', () => {
    const jsonLine =
      '{"id": 0, "conversations": [{"role": "user", "content": "1+1等于几？"}, {"role": "assistant", "content": "等于2。"}]}';

    // 1. 4-space indented language header followed by unindented code body
    const indentedHeaderPaste = markdownPaste(`    text\n${jsonLine}`);
    expect(indentedHeaderPaste).toEqual([
      {
        type: 'codeBlock',
        attrs: { language: 'text' },
        content: [{ type: 'text', text: jsonLine }],
      },
    ]);

    // 2. Webpage plain-text copy with language + Copy button text + code body
    const webPlainCopy = markdownPaste(`text\n复制代码\n${jsonLine}`);
    expect(webPlainCopy).toEqual([
      {
        type: 'codeBlock',
        attrs: { language: 'text' },
        content: [{ type: 'text', text: jsonLine }],
      },
    ]);

    // 3. 4-space indented fenced block copied out of a nested list item
    const indentedFence = markdownPaste(`    \`\`\`json\n    ${jsonLine}\n    \`\`\``);
    expect(indentedFence).toEqual([
      {
        type: 'codeBlock',
        attrs: { language: 'json' },
        content: [{ type: 'text', text: jsonLine }],
      },
    ]);

    // Normal prose does not false-positive
    expect(markdownPaste('text\n今天天气不错，我们继续复习微调指标。')).toBeNull();
  });

  it('tracks internal code-block copies for plain-text paste disambiguation', () => {
    const snippet = '{"id": 0, "role": "user"}';
    expect(isRecentInternalCodeCopy(snippet)).toBe(false);
    recordInternalCodeCopy(snippet);
    expect(isRecentInternalCodeCopy(snippet)).toBe(true);
    expect(isRecentInternalCodeCopy(snippet.replace('\n', '\r\n'))).toBe(true);
    expect(isRecentInternalCodeCopy('different snippet')).toBe(false);
  });
});
