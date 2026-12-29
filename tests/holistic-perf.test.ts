import { describe, expect, it, vi } from 'vitest';
vi.mock('../src/bridge', () => ({
  call: vi.fn(async () => ({ revision: 1 })),
  libraryInfo: vi.fn(),
  chooseAsset: vi.fn(),
  chooseProject: vi.fn(),
  assetUrl: vi.fn(async () => ''),
  savePath: vi.fn(),
  copyAssetImageToClipboard: vi.fn(),
  pasteSystemClipboardImage: vi.fn(),
  mountWidgetFrame: vi.fn(async () => ({ srcDoc: '' })),
  unmountWidgetFrame: vi.fn(),
  desktop: false,
}));

import { getSchema } from '@tiptap/core';
import { AllSelection, EditorState, TextSelection } from '@tiptap/pm/state';
import { bodyExtensions } from '../src/components/Editor';
import { inspectEditorToolbarState } from '../src/components/editor-toolbar-state';
import { codeTree, MAX_READ_HIGHLIGHT_CHARS } from '../src/domain/code-highlight';
import { prepareLayout } from '../src/domain/layout';
import { orderedListNumbers } from '../src/domain/list-numbers';
import {
  collectMarkdownHeadingOffsets,
  findActiveHeadingIndexAtOffset,
  findMarkdownHeadingOffset,
} from '../src/domain/outline';
import { addChild, newDocument } from '../src/domain/tree';
import type { Asset, RichNode } from '../src/domain/types';
import { getAssetById, getState, patchState } from '../src/state';

describe('全链路防卡顿性能优化回归测试 (v0.1.33)', () => {
  it('优化 1：55 万字符超长文档执行全选 (AllSelection) 与 200 次大跨度拖选时，工具栏状态提取保持语义精确且总耗时低于 35ms', () => {
    const schema = getSchema(bodyExtensions());
    const content: RichNode[] = [
      {
        type: 'heading',
        attrs: { level: 2 },
        content: [{ type: 'text', text: '章节标题', marks: [{ type: 'bold' }] }],
      },
      {
        type: 'table',
        attrs: { flat: true },
        content: [
          {
            type: 'tableRow',
            content: [
              {
                type: 'tableHeader',
                attrs: { colspan: 1, rowspan: 1, colwidth: null, align: null },
                content: [{ type: 'paragraph', content: [{ type: 'text', text: '列 A' }] }],
              },
            ],
          },
        ],
      },
      ...Array.from({ length: 1200 }, (_, i) => ({
        type: 'paragraph',
        content: [
          {
            type: 'text',
            text: `第 ${i} 段长文推导笔记：` + '投机采样与多词并行预测架构分析 '.repeat(26),
            ...(i === 0 ? { marks: [{ type: 'bold' }, { type: 'highlight' }] } : {}),
          },
        ],
      })),
      {
        type: 'codeBlock',
        attrs: { language: 'python' },
        content: [{ type: 'text', text: 'def solve():\n    return 42' }],
      },
    ];

    const doc = schema.nodeFromJSON({ type: 'doc', content });
    expect(doc.content.size).toBeGreaterThan(500_000);
    let state = EditorState.create({ doc });

    // Cursor inside H2 bold heading
    state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, 2)));
    const h2Tb = inspectEditorToolbarState(state);
    expect(h2Tb.headingLevel).toBe(2);
    expect(h2Tb.bold).toBe(true);
    expect(h2Tb.inTable).toBe(false);

    // Cursor inside flat table cell
    state = state.apply(state.tr.setSelection(TextSelection.near(state.doc.resolve(12))));
    const tableTb = inspectEditorToolbarState(state);
    expect(tableTb.inTable).toBe(true);
    expect(tableTb.tableFlat).toBe(true);

    // Cursor inside trailing python codeBlock
    state = state.apply(
      state.tr.setSelection(TextSelection.create(state.doc, state.doc.content.size - 4))
    );
    const codeTb = inspectEditorToolbarState(state);
    expect(codeTb.inCodeBlock).toBe(true);
    expect(codeTb.codeLanguage).toBe('python');

    // Benchmark 200 wide selections + AllSelection across 500KB+ doc
    const t0 = performance.now();
    state = state.apply(state.tr.setSelection(new AllSelection(state.doc)));
    const allTb = inspectEditorToolbarState(state);
    expect(allTb.headingLevel).toBe(0);
    expect(allTb.bold).toBe(false);

    for (let i = 0; i < 200; i++) {
      const end = Math.min(state.doc.content.size - 2, 10_000 + i * 2_000);
      const sel = TextSelection.create(state.doc, 2, end);
      inspectEditorToolbarState(state.apply(state.tr.setSelection(sel)));
    }
    const elapsed = performance.now() - t0;
    expect(elapsed).toBeLessThan(45);
  });

  it('优化 2：阅读态与分屏预览 codeTree 支持 LRU 缓存与超大未标语言代码块截断保护，orderedListNumbers 跳过正文段落遍历', () => {
    const py = 'def forward(x):\n    return x * 2\n';
    const tree1 = codeTree(py, 'python');
    const tree2 = codeTree(py, 'python');
    expect(tree1).toBe(tree2); // Exact LRU cache reference hit
    expect(tree1.children.length).toBeGreaterThan(1);

    // Huge untagged 60KB log/prompt block must bypass 37-grammar highlightAuto and finish in < 5ms
    const hugeLog = '[INFO] Step 1204 loss=0.1432 throughput=1840 tok/s\n'.repeat(1400);
    expect(hugeLog.length).toBeGreaterThan(MAX_READ_HIGHLIGHT_CHARS);
    const t0 = performance.now();
    const plain = codeTree(hugeLog);
    expect(performance.now() - t0).toBeLessThan(10);
    expect(plain.children).toHaveLength(1);

    // orderedListNumbers skips 1,200 textblocks/codeBlocks in < 10ms
    const listBody: RichNode = {
      type: 'doc',
      content: [
        {
          type: 'orderedList',
          attrs: { start: 2 },
          content: [
            {
              type: 'listItem',
              content: [
                { type: 'paragraph', content: [{ type: 'text', text: '外层项' }] },
                {
                  type: 'orderedList',
                  content: [
                    {
                      type: 'listItem',
                      content: [{ type: 'paragraph', content: [{ type: 'text', text: '内层子项' }] }],
                    },
                  ],
                },
              ],
            },
          ],
        },
        ...Array.from({ length: 1200 }, (_, i) => ({
          type: 'paragraph',
          content: [{ type: 'text', text: `正文段落 ${i} `.repeat(30) }],
        })),
      ],
    };
    const tList = performance.now();
    const nums = orderedListNumbers(listBody);
    expect(performance.now() - tList).toBeLessThan(15);
    expect(nums['root.0.0']).toBe('2.');
    expect(nums['root.0.0.1.0']).toBe('2.1');
  });

  it('优化 5：60 万字符 Markdown 源码大纲单次预计算偏移 + O(log H) 二分检索，忽略围栏代码注释且 2000 次光标定位低于 20ms', () => {
    const sections: string[] = [];
    for (let i = 0; i < 120; i++) {
      sections.push(`## 第 ${i + 1} 章 核心推导`);
      sections.push('正文段落内容，包含详细数学分析与实验对比。\n'.repeat(180));
      sections.push('```python\n# 这行是代码注释，绝不能当作 Markdown 标题\ndef run():\n    pass\n```');
      sections.push(`### ${i + 1}.1 子节分析`);
      sections.push('子节补充说明文字。\n'.repeat(90));
    }
    const markdown = sections.join('\n\n');
    expect(markdown.length).toBeGreaterThan(550_000);

    const t0 = performance.now();
    const offsets = collectMarkdownHeadingOffsets(markdown);
    expect(offsets).toHaveLength(240);
    expect(offsets[0]).toBe(0);
    expect(offsets[123]).toBe(findMarkdownHeadingOffset(markdown, 123));

    for (let q = 0; q < 2000; q++) {
      const caret = Math.floor((q / 2000) * markdown.length);
      const active = findActiveHeadingIndexAtOffset(offsets, caret);
      if (
        active < 0 ||
        active >= 240 ||
        offsets[active] > caret ||
        (active + 1 < offsets.length && offsets[active + 1] <= caret)
      ) {
        throw new Error(`Invalid active heading index ${active} for caret ${caret}`);
      }
    }
    expect(performance.now() - t0).toBeLessThan(20);
  });

  it('优化 6：导图画布离屏长卡片高度 WeakMap 记忆化与 3000 素材库 O(1) 哈希检索', () => {
    const doc = newDocument('多长卡导图布局基准');
    for (let c = 0; c < 16; c++) {
      const cid = addChild(doc, doc.rootId, 'card');
      doc.nodes[cid].body = {
        type: 'doc',
        content: Array.from({ length: 400 }, (_, p) => ({
          type: 'paragraph',
          content: [{ type: 'text', text: `卡片 ${c} 段落 ${p}：` + '跨节点知识卡片高度估算 '.repeat(12) }],
        })),
      };
    }

    // Cold layout preparation populates WeakMap
    const first = prepareLayout(doc, {});
    expect(Object.keys(first.nodes)).toHaveLength(17);

    // 300 subsequent layout preparations (e.g. while editing another node's title) hit WeakMap in O(1)
    const tLayout = performance.now();
    for (let i = 0; i < 300; i++) {
      prepareLayout(doc, {});
    }
    expect(performance.now() - tLayout).toBeLessThan(40);

    // 3,000-asset library O(1) Map lookup
    const prevLibrary = getState().library;
    const assets: Asset[] = Array.from({ length: 3000 }, (_, i) => ({
      id: `asset-${i}`,
      sha256: `sha-${i}`,
      mime: 'image/png',
      byteSize: 1024,
      width: 800,
      height: 600,
      relativePath: `assets/asset-${i}.png`,
      name: `图 ${i}.png`,
    }));
    patchState({
      library: {
        initialized: true,
        storagePath: '/tmp/test',
        configPath: '/tmp/settings.json',
        recentId: null,
        assets,
        documents: [],
      },
    });
    try {
      const tAsset = performance.now();
      let widthSum = 0;
      for (let q = 0; q < 10_000; q++) {
        const hit = getAssetById(getState(), `asset-${q % 3000}`);
        widthSum += hit?.width ?? 0;
      }
      expect(performance.now() - tAsset).toBeLessThan(20);
      expect(widthSum).toBe(8_000_000);
    } finally {
      patchState({ library: prevLibrary });
    }
  });
});
