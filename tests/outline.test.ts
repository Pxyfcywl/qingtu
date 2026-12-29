import { describe, expect, it } from 'vitest';
import {
  collectParentOutlineIndices,
  extractOutlineItems,
  filterVisibleOutlineItems,
  findMarkdownHeadingOffset,
  resolveDisplayedActiveOutlineIndex,
} from '../src/domain/outline';
import type { RichNode } from '../src/domain/types';

describe('融合式结构化大纲（公式提取、相对深度、论文编号与折叠联动）', () => {
  const sampleBody: RichNode = {
    type: 'doc',
    content: [
      { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: '投机解码' }] },
      { type: 'heading', attrs: { level: 3 }, content: [{ type: 'text', text: '无损型定理' }] },
      {
        type: 'heading',
        attrs: { level: 4 },
        content: [
          { type: 'text', text: '单步输出为什么严格等于 ' },
          { type: 'mathInline', attrs: { latex: 'p(x)' } },
          { type: 'text', text: ' ？' },
        ],
      },
      {
        type: 'heading',
        attrs: { level: 4 },
        content: [
          { type: 'text', text: '使用 ' },
          { type: 'text', text: 'max(0, p-q)', marks: [{ type: 'code' }] },
          { type: 'text', text: ' 重采样' },
        ],
      },
      { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Dflash' }] },
      { type: 'heading', attrs: { level: 5 }, content: [{ type: 'text', text: '跨级小节自动紧凑缩进' }] },
    ],
  };

  it('完整保留标题内的行内公式与行内代码片段，不再吞掉 $p(x)$', () => {
    const items = extractOutlineItems(sampleBody);
    expect(items).toHaveLength(6);

    const mathHeading = items[2];
    expect(mathHeading.plainText).toBe('单步输出为什么严格等于 p(x) ？');
    expect(mathHeading.segments).toEqual([
      { kind: 'text', text: '单步输出为什么严格等于 ' },
      { kind: 'math', latex: 'p(x)' },
      { kind: 'text', text: ' ？' },
    ]);

    const codeHeading = items[3];
    expect(codeHeading.segments).toEqual([
      { kind: 'text', text: '使用 ' },
      { kind: 'code', text: 'max(0, p-q)' },
      { kind: 'text', text: ' 重采样' },
    ]);
  });

  it('以 H2 起步或跳级（H2 -> H5）时按祖先栈归一化视觉深度并生成准确论文编号', () => {
    const items = extractOutlineItems(sampleBody);
    expect(items.map(it => ({ depth: it.depth, num: it.sectionNumber, hasKids: it.hasChildren }))).toEqual([
      { depth: 0, num: '1', hasKids: true },
      { depth: 1, num: '1.1', hasKids: true },
      { depth: 2, num: '1.1.1', hasKids: false },
      { depth: 2, num: '1.1.2', hasKids: false },
      { depth: 0, num: '2', hasKids: true },
      { depth: 1, num: '2.1', hasKids: false },
    ]);
    expect(collectParentOutlineIndices(items)).toEqual([0, 1, 4]);
  });

  it('折叠父章节后隐藏所有后代小节，并将阅读高亮自动归并至被折叠的父章节', () => {
    const items = extractOutlineItems(sampleBody);
    const collapsed = new Set<number>([0]);
    const visible = filterVisibleOutlineItems(items, collapsed);
    expect(visible.map(v => v.plainText)).toEqual(['投机解码', 'Dflash', '跨级小节自动紧凑缩进']);

    // Reading index 2 ('1.1.1') while chapter 0 ('1') is folded highlights chapter 0
    expect(resolveDisplayedActiveOutlineIndex(items, 2, collapsed)).toBe(0);
    // Reading index 5 ('2.1') while chapter 4 ('2') is open highlights index 5 directly
    expect(resolveDisplayedActiveOutlineIndex(items, 5, collapsed)).toBe(5);
  });

  it('源码定位跳过代码块内的 # 注释，准确匹配带公式或加粗语法的真实标题偏移', () => {
    const md = [
      '## 投机解码',
      '```python',
      '# 这不是标题',
      'x = 1',
      '```',
      '### 单步输出为什么严格等于 $p(x)$ ？',
      '正文内容',
      '## **Dflash** 架构',
    ].join('\n');

    expect(findMarkdownHeadingOffset(md, 0)).toBe(0);
    const secondOffset = findMarkdownHeadingOffset(md, 1);
    expect(md.slice(secondOffset).startsWith('### 单步输出为什么严格等于 $p(x)$ ？')).toBe(true);
    const thirdOffset = findMarkdownHeadingOffset(md, 2);
    expect(md.slice(thirdOffset).startsWith('## **Dflash** 架构')).toBe(true);
  });
});
