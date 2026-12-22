import { describe, expect, it } from 'vitest';
import { validateBody } from '../src/domain/body';
import { parseMarkdownDocument, serializeMarkdownDocument } from '../src/domain/markdown-document';
import { markdownPaste } from '../src/domain/markdown-paste';
import { presentationParts } from '../src/domain/presentation';
import { toggleBodyTaskAtPath } from '../src/components/RichContent';
import type { RichNode } from '../src/domain/types';

const findNodes = (node: RichNode, type: string): RichNode[] => [
  ...(node.type === type ? [node] : []),
  ...(node.content ?? []).flatMap(child => findNodes(child, type)),
];

describe('Typora 级 Markdown 扩展语法、双向源码同步与粘贴', () => {
  it('待办任务列表（含嵌套子任务）、高亮、下划线、上下标与删除线双向无损同步且不回退 JSON', () => {
    const source = [
      '# 论文阅读清单',
      '',
      '包含 ==核心结论==、<u>关键假设</u>、H~2~O、x^2^ 以及 ~~旧基线~~。',
      '',
      '- [ ] 复现主实验',
      '  - [x] 下载数据集',
      '  - [ ] 核对评测指标',
      '- [x] 整理导图笔记',
    ].join('\n');

    const body = parseMarkdownDocument(source);
    validateBody(body);

    const tasks = findNodes(body, 'taskItem');
    expect(tasks).toHaveLength(4);
    expect(tasks.map(t => t.attrs?.checked)).toEqual([false, true, false, true]);

    const marks = findNodes(body, 'text').flatMap(t => (t.marks ?? []).map(m => m.type));
    expect(marks).toEqual(expect.arrayContaining(['highlight', 'underline', 'subscript', 'superscript', 'strike']));

    const serialized = serializeMarkdownDocument(body);
    expect(serialized).not.toContain('qingtu-node-json');
    expect(serialized).toContain('- [ ] 复现主实验');
    expect(serialized).toContain('  - [x] 下载数据集');
    expect(serialized).toContain('==核心结论==');
    expect(serialized).toContain('<u>关键假设</u>');
    expect(serialized).toContain('~2~');
    expect(serialized).toContain('^2^');
    expect(serialized).toContain('~~旧基线~~');

    const reparsed = parseMarkdownDocument(serialized);
    expect(findNodes(reparsed, 'taskItem').map(t => t.attrs?.checked)).toEqual([false, true, false, true]);
  });

  it('五类提示块 Callout（含 Obsidian 别名与自定义标题）与 Mermaid 图表并存且双向无损同步', () => {
    const source = [
      '> [!IMPORTANT] 评测指标防刷分要点',
      '>',
      '> 必须检查 ==首秒打招呼== 与公式 $R_{1+}$。',
      '',
      '> [!QUESTION]',
      '> 多轮召回率为什么偏低？',
      '',
      '```mermaid',
      'flowchart LR',
      '  A[输入] --> B[Pele 渲染]',
      '```',
    ].join('\n');

    const body = parseMarkdownDocument(source);
    validateBody(body);

    const callouts = findNodes(body, 'callout');
    expect(callouts).toHaveLength(2);
    expect(callouts[0].attrs).toEqual({ kind: 'important', title: '评测指标防刷分要点' });
    expect(callouts[1].attrs?.kind).toBe('important');
    expect(findNodes(body, 'mathInline')[0].attrs?.latex).toBe('R_{1+}');
    expect(findNodes(body, 'codeBlock')[0].attrs?.language).toBe('mermaid');

    const serialized = serializeMarkdownDocument(body);
    expect(serialized).not.toContain('qingtu-node-json');
    expect(serialized).toContain('> [!IMPORTANT] 评测指标防刷分要点');
    expect(serialized).toContain('```mermaid');
  });

  it('支持直接粘贴待办清单、提示块与高亮文本，以及阅读态按路径切换待办勾选和演示拆页', () => {
    const pasted = markdownPaste('- [ ] 第一步\n- [x] 第二步\n\n> [!TIP]\n> 试试 ==荧光笔==')!;
    expect(pasted).not.toBeNull();
    const doc: RichNode = { type: 'doc', content: pasted };
    validateBody(doc);
    expect(findNodes(doc, 'taskItem')).toHaveLength(2);
    expect(findNodes(doc, 'callout')[0].attrs?.kind).toBe('tip');

    // Toggle first taskItem directly as in mindmap card read mode
    toggleBodyTaskAtPath(doc, [0, 0], true);
    expect(findNodes(doc, 'taskItem')[0].attrs?.checked).toBe(true);

    // Presentation paginator splits taskList items cleanly
    const parts = presentationParts(doc.content!);
    expect(parts.filter(p => p.kind === 'list')).toHaveLength(2);
  });
});
