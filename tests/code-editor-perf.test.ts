import { describe, expect, it } from 'vitest';
import { getSchema } from '@tiptap/core';
import { EditorState, Plugin, TextSelection } from '@tiptap/pm/state';
import { bodyExtensions, computeEditorCommitDelay } from '../src/components/Editor';
import { buildListNumberDecorations, isSingleTextblockInlineEdit } from '../src/components/ListNumbers';
import {
  computeCodeSpans,
  createSmartCodeHighlightPlugin,
  smartCodeHighlightKey,
} from '../src/components/smart-code-highlight';
import {
  getRememberedWidgetHeight,
  rememberWidgetHeight,
} from '../src/components/widget-runtime';
import { estimateNodeMemoryBytes } from '../src/state';
import { makeNode } from '../src/domain/tree';

describe('代码块增量缓存与零卡顿输入优化', () => {
  it('显式语言与未指定语言均可高亮，且跳过 Mermaid 与超大交互组件源码的冗余装饰', () => {
    const pySpans = computeCodeSpans('def hello(x):\n  return 42', 'python');
    expect(pySpans.some(s => s.className.includes('hljs-keyword'))).toBe(true);
    expect(pySpans.some(s => s.className.includes('hljs-number'))).toBe(true);

    // Untagged prompt/XML snippet from user's note
    const autoSpans = computeCodeSpans('<sys> <q: 常驻请求>\n<img_1> ... <img_12>\n</sys>', null);
    expect(autoSpans.length).toBeGreaterThan(0);

    // Mermaid and large html-widget (>3600 chars) skip inline decoration spans
    expect(computeCodeSpans('flowchart TD\n  A --> B', 'mermaid')).toEqual([]);
    const hugeWidget = '<!DOCTYPE html><html><body>' + '<div>slot</div>'.repeat(400) + '</body></html>';
    expect(hugeWidget.length).toBeGreaterThan(3600);
    expect(computeCodeSpans(hugeWidget, 'html-widget')).toEqual([]);

    // Small html-widget uses single-grammar XML highlighting directly
    const smallWidget = '<div class="box"><button>OK</button></div>';
    expect(computeCodeSpans(smallWidget, 'html-widget').length).toBeGreaterThan(0);
  });

  it('同卡片包含两套 3 万字符交互组件时，在未指定语言代码块内连续敲击 60 键总耗时低于 35ms', () => {
    const schema = getSchema(bodyExtensions());
    const plugin = createSmartCodeHighlightPlugin('codeBlock');
    const bigHtml = '<!DOCTYPE html><html><head><style>' + '.card{color:#fff;padding:12px;}'.repeat(500) + '</style></head><body>' + '<div class="slot">MTP</div>'.repeat(550) + '</body></html>';
    expect(bigHtml.length).toBeGreaterThan(28000);

    const doc = schema.nodeFromJSON({
      type: 'doc',
      content: [
        { type: 'codeBlock', attrs: { language: 'html-widget' }, content: [{ type: 'text', text: bigHtml }] },
        { type: 'codeBlock', attrs: { language: 'html-widget' }, content: [{ type: 'text', text: bigHtml }] },
        { type: 'codeBlock', attrs: { language: 'python' }, content: [{ type: 'text', text: 'def train():\n    return 1\n'.repeat(20) }] },
        {
          type: 'codeBlock',
          attrs: { language: null },
          content: [{ type: 'text', text: '模型输入\n<sys> <q: 常驻请求>\n<decision_marker>' }],
        },
      ],
    });

    let state = EditorState.create({ doc, plugins: [plugin] });

    // Place cursor at the end of the last (untagged) codeBlock
    const cursorAtEnd = state.doc.content.size - 1;
    state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, cursorAtEnd)));

    const typed = ' # 算点积得三分类分布，直接与真值标签算 CE Loss <act_stby> Standby 描述文本 </act_stby>';
    const start = performance.now();
    for (const ch of Array.from(typed)) {
      const pos = state.selection.from;
      state = state.apply(state.tr.insertText(ch, pos));
    }
    const elapsedKeystrokes = performance.now() - start;
    expect(elapsedKeystrokes).toBeLessThan(35);

    // Trigger trailing idle refresh and verify only the edited block recomputes cleanly
    const refreshStart = performance.now();
    state = state.apply(state.tr.setMeta('qingtuCodeHighlightRefresh', true));
    const elapsedRefresh = performance.now() - refreshStart;
    expect(elapsedRefresh).toBeLessThan(35);

    const decos = smartCodeHighlightKey.getState(state);
    expect(decos).toBeDefined();
    expect(decos!.find().length).toBeGreaterThan(0);
  });

  it('超长单卡（1200+ 块、60 万字符、8 套大型交互组件与多级有序列表）连续打字 60 键总耗时低于 35ms，且配套缓存与防抖策略生效', () => {
    const schema = getSchema(bodyExtensions());
    const highlightPlugin = createSmartCodeHighlightPlugin('codeBlock');
    const listPlugin = new Plugin({
      state: {
        init: (_c, s) => buildListNumberDecorations(s.doc),
        apply: (tr, cur) =>
          !tr.docChanged
            ? cur
            : isSingleTextblockInlineEdit(tr)
              ? cur.map(tr.mapping, tr.doc)
              : buildListNumberDecorations(tr.doc),
      },
    });

    const bigHtml = '<!DOCTYPE html><html><head><style>' + '.slot{color:#178e87;padding:8px;}'.repeat(700) + '</style></head><body>' + '<div>DFlash2</div>'.repeat(800) + '</body></html>';
    const content = [
      {
        type: 'orderedList',
        content: [
          { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: '一级推导步骤' }] }] },
          { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: '二级实验验证' }] }] },
        ],
      },
      ...Array.from({ length: 8 }, () => ({
        type: 'codeBlock',
        attrs: { language: 'html-widget' },
        content: [{ type: 'text', text: bigHtml }],
      })),
      ...Array.from({ length: 1200 }, (_, i) => ({
        type: 'paragraph',
        content: [{ type: 'text', text: `第 ${i} 段论文精读笔记：` + '无偏拒绝重采样与多词并行预测 '.repeat(18) }],
      })),
    ];

    const doc = schema.nodeFromJSON({ type: 'doc', content });
    expect(doc.content.size).toBeGreaterThan(550_000);

    let state = EditorState.create({ doc, plugins: [highlightPlugin, listPlugin] });
    state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, state.doc.content.size - 2)));

    const typed = ' —— 在 60 万字符超长单卡末尾继续流畅书写而不触发任何全树 toJSON() 序列化！';
    const start = performance.now();
    for (const ch of Array.from(typed)) {
      state = state.apply(state.tr.insertText(ch, state.selection.from));
    }
    const elapsed = performance.now() - start;
    expect(elapsed).toBeLessThan(35);

    // Adaptive commit delay scales smoothly with document size
    expect(computeEditorCommitDelay(4_000)).toBe(90);
    expect(computeEditorCommitDelay(40_000)).toBe(200);
    expect(computeEditorCommitDelay(160_000)).toBe(320);
    expect(computeEditorCommitDelay(600_000)).toBe(450);

    // Zero-allocation memory estimator & widget height cache
    const sampleCard = makeNode(null, 'card', '超长论文笔记');
    sampleCard.body = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: '测试'.repeat(5000) }] }] };
    expect(estimateNodeMemoryBytes(sampleCard)).toBeGreaterThan(20_000);

    rememberWidgetHeight(bigHtml, 512);
    expect(getRememberedWidgetHeight(bigHtml)).toBe(512);
  });
});
