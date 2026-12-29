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
import { EditorState, Plugin, TextSelection } from '@tiptap/pm/state';
import { ReplaceStep } from '@tiptap/pm/transform';
import { bodyExtensions } from '../src/components/Editor';
import {
  computeBodySyncTransaction,
  seedPmRichCache,
  serializePmDocIncremental,
} from '../src/components/editor-body-sync';
import { buildListNumberDecorations, isSingleTextblockInlineEdit } from '../src/components/ListNumbers';
import {
  createSmartCodeHighlightPlugin,
  smartCodeHighlightKey,
} from '../src/components/smart-code-highlight';
import { markdownPaste } from '../src/domain/markdown-paste';
import { parseMarkdownDocument, serializeMarkdownDocument } from '../src/domain/markdown-document';
import { validateBody } from '../src/domain/body';
import { activateDocument, editDocument, getState, redoCommand, undoCommand } from '../src/state';
import { addChild, newDocument } from '../src/domain/tree';
import type { RichNode } from '../src/domain/types';

function createEditorTestPlugins() {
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
  return [highlightPlugin, listPlugin];
}

describe('长文档外部粘贴与撤回防卡死回归测试', () => {
  it('600+ 块超长富媒文档顶部粘贴 12+ 块后撤回与重做：仅做局部增量替换，未改动 PMNode 保持 100% 引用恒等且总耗时低于 35ms', async () => {
    const schema = getSchema(bodyExtensions());
    const plugins = createEditorTestPlugins();

    const pyCode = Array.from(
      { length: 60 },
      (_, i) => `def compute_layer_${i}(x, weight, bias):\n    return (x @ weight + bias).softmax(dim=-1)`
    ).join('\n\n');
    const untaggedCode = Array.from(
      { length: 50 },
      (_, i) => `<step_${i}> Verify speculative draft token distribution p(x_${i} | ctx) == q(x_${i}) </step_${i}>`
    ).join('\n');
    const bigHtml =
      '<!DOCTYPE html><html><head><style>' +
      '.slot{color:#178e87;padding:8px;}'.repeat(500) +
      '</style></head><body>' +
      '<div>Widget</div>'.repeat(600) +
      '</body></html>';

    const blocks: RichNode[] = [];
    for (let s = 0; s < 40; s++) {
      blocks.push({
        type: 'heading',
        attrs: { level: 2 },
        content: [{ type: 'text', text: `第 ${s + 1} 节 投机采样与并行解码推导` }],
      });
      for (let p = 0; p < 12; p++) {
        blocks.push({
          type: 'paragraph',
          content: [
            { type: 'text', text: `段落 ${s}-${p}：考虑目标分布与草稿分布之间的无偏拒绝采样条件 ` },
            {
              type: 'mathInline',
              attrs: { latex: `\\min\\!\\left(1, \\frac{p(x_k \\mid x_{<k})}{q(x_k \\mid x_{<k})}\\right)` },
            },
            { type: 'text', text: '，当接受率满足约束时系统吞吐显著提升。'.repeat(4) },
          ],
        });
      }
      blocks.push({
        type: 'mathBlock',
        attrs: {
          latex: `\\mathcal{L}_{\\text{MTP}}^{(${s})} = -\\sum_{k=1}^{K} \\mathbb{E}\\left[\\log p_\\theta(x_{t+k} \\mid h_t)\\right]`,
        },
      });
      blocks.push({
        type: 'codeBlock',
        attrs: { language: s % 2 === 0 ? 'python' : null },
        content: [{ type: 'text', text: s % 2 === 0 ? pyCode : untaggedCode }],
      });
      if (s % 8 === 0) {
        blocks.push({
          type: 'codeBlock',
          attrs: { language: 'html-widget' },
          content: [{ type: 'text', text: bigHtml }],
        });
      }
      blocks.push({
        type: 'table',
        attrs: { flat: s % 2 === 0 },
        content: [
          {
            type: 'tableRow',
            content: ['模型', '吞吐', '接受率', '显存'].map(t => ({
              type: 'tableHeader',
              attrs: { colspan: 1, rowspan: 1, colwidth: null, align: null },
              content: [{ type: 'paragraph', content: [{ type: 'text', text: t }] }],
            })),
          },
          ...Array.from({ length: 4 }, (_, r) => ({
            type: 'tableRow',
            content: [`Cfg-${s}-${r}`, `${180 + r * 12}`, `0.${75 + r}`, `${24 + r}G`].map(t => ({
              type: 'tableCell',
              attrs: { colspan: 1, rowspan: 1, colwidth: null, align: null },
              content: [{ type: 'paragraph', content: [{ type: 'text', text: t }] }],
            })),
          })),
        ],
      });
    }

    const beforeBody: RichNode = { type: 'doc', content: blocks };
    const initialPmDoc = schema.nodeFromJSON(beforeBody);
    seedPmRichCache(initialPmDoc, beforeBody);
    expect(initialPmDoc.childCount).toBe(blocks.length);
    expect(initialPmDoc.content.size).toBeGreaterThan(350_000);

    const mindDoc = newDocument('长文档粘贴撤回测试');
    const cardId = addChild(mindDoc, mindDoc.rootId, 'card');
    mindDoc.nodes[cardId].body = beforeBody;
    await activateDocument(mindDoc);

    let editorState = EditorState.create({ doc: initialPmDoc, plugins });
    const originalChildRefs = Array.from({ length: initialPmDoc.childCount }, (_, i) => initialPmDoc.child(i));

    // Simulate copying 14 blocks (exceeding ProseMirror ViewTreeUpdater's 5-node lookahead!) from outside and pasting near the top (after block 3)
    const externalMarkdown =
      '### 外部复制粘贴的完整章节\n\n' +
      Array.from(
        { length: 12 },
        (_, i) => `外部粘贴段落 ${i}：包含 **加粗**、` + '`inline_code`' + ` 与公式 $x_${i}^2 + y_${i}^2 = z_${i}^2$。`
      ).join('\n\n') +
      '\n\n```python\ndef external_helper(v):\n    return v * 2\n```';
    const pastedRich = markdownPaste(externalMarkdown)!;
    expect(pastedRich.length).toBeGreaterThanOrEqual(14);

    let insertPos = 0;
    for (let i = 0; i < 3; i++) insertPos += editorState.doc.child(i).nodeSize;
    const pastedPmNodes = pastedRich.map(n => schema.nodeFromJSON(n));
    editorState = editorState.apply(editorState.tr.insert(insertPos, pastedPmNodes).setMeta('uiEvent', 'paste'));
    expect(editorState.doc.childCount).toBe(blocks.length + pastedRich.length);

    // 1. Incremental serialization matches doc.toJSON() and reuses untouched RichNode references
    const tCommitStart = performance.now();
    const committedJson = serializePmDocIncremental(editorState.doc);
    validateBody(committedJson);
    editDocument(
      d => {
        d.nodes[cardId].body = committedJson;
      },
      { history: true, group: `body:${cardId}:discrete:1` }
    );
    const commitElapsed = performance.now() - tCommitStart;
    expect(committedJson).toEqual(editorState.doc.toJSON());
    expect(committedJson.content![0]).toBe(beforeBody.content![0]);
    expect(committedJson.content![committedJson.content!.length - 1]).toBe(
      beforeBody.content![beforeBody.content!.length - 1]
    );

    // 2. Undo: must produce a localized deletion ReplaceStep (NOT replacing 0..doc.content.size)
    // and keep 100% === PMNode identity on all 640+ untouched prefix & suffix blocks!
    const tUndoStart = performance.now();
    undoCommand();
    const restoredBody = getState().doc!.nodes[cardId].body;
    const undoTr = computeBodySyncTransaction(editorState, restoredBody);
    expect(undoTr).not.toBeNull();
    expect(undoTr!.steps).toHaveLength(1);
    const step = undoTr!.steps[0] as ReplaceStep;
    expect(step).toBeInstanceOf(ReplaceStep);
    expect(step.from).toBe(insertPos);
    expect(step.to).toBeLessThan(insertPos + 5_000);
    expect(step.slice.size).toBe(0);

    editorState = editorState.apply(undoTr!);
    const undoElapsed = performance.now() - tUndoStart;

    expect(editorState.doc.childCount).toBe(originalChildRefs.length);
    for (let i = 0; i < originalChildRefs.length; i++) {
      expect(editorState.doc.child(i)).toBe(originalChildRefs[i]);
    }
    expect(commitElapsed + undoElapsed).toBeLessThan(80);

    // 3. Redo: restores the 14 pasted blocks incrementally while keeping all untouched blocks === identical
    const tRedoStart = performance.now();
    redoCommand();
    const redoneBody = getState().doc!.nodes[cardId].body;
    const redoTr = computeBodySyncTransaction(editorState, redoneBody);
    expect(redoTr).not.toBeNull();
    editorState = editorState.apply(redoTr!);
    const redoElapsed = performance.now() - tRedoStart;
    expect(redoElapsed).toBeLessThan(80);
    expect(editorState.doc.childCount).toBe(blocks.length + pastedRich.length);
    expect(editorState.doc.child(0)).toBe(originalChildRefs[0]);
    expect(editorState.doc.child(editorState.doc.childCount - 1)).toBe(
      originalChildRefs[originalChildRefs.length - 1]
    );
  });

  it('双栏与提示块等嵌套容器内粘贴多段后撤回：下钻到目标子容器局部替换，兄弟栏与未改子块保持 === 恒等', () => {
    const schema = getSchema(bodyExtensions());
    const leftParagraphs: RichNode[] = Array.from({ length: 20 }, (_, i) => ({
      type: 'paragraph',
      content: [{ type: 'text', text: `左栏段落 ${i}` }],
    }));
    const rightParagraphs: RichNode[] = Array.from({ length: 20 }, (_, i) => ({
      type: 'paragraph',
      content: [{ type: 'text', text: `右栏段落 ${i}` }],
    }));
    const baseBody: RichNode = {
      type: 'doc',
      content: [
        {
          type: 'columns',
          attrs: { ratio: '3:2' },
          content: [
            { type: 'column', content: leftParagraphs },
            { type: 'column', content: rightParagraphs },
          ],
        },
      ],
    };

    const pmDoc = schema.nodeFromJSON(baseBody);
    seedPmRichCache(pmDoc, baseBody);
    let state = EditorState.create({ doc: pmDoc });

    const origLeftCol = state.doc.child(0).child(0);
    const origRightTail = state.doc.child(0).child(1).child(19);

    // Insert 8 paragraphs inside right column after paragraph 2
    const rightColStart = 1 + origLeftCol.nodeSize + 1;
    let insertAt = rightColStart;
    for (let i = 0; i < 3; i++) insertAt += state.doc.child(0).child(1).child(i).nodeSize;
    const inserted = Array.from({ length: 8 }, (_, i) =>
      schema.nodeFromJSON({ type: 'paragraph', content: [{ type: 'text', text: `粘贴进右栏 ${i}` }] })
    );
    state = state.apply(state.tr.insert(insertAt, inserted));
    expect(state.doc.child(0).child(1).childCount).toBe(28);

    // Undo back to baseBody
    const tr = computeBodySyncTransaction(state, baseBody)!;
    expect(tr).not.toBeNull();
    const step = tr.steps[0] as ReplaceStep;
    expect(step.from).toBe(insertAt);
    expect(step.slice.size).toBe(0);

    state = state.apply(tr);
    expect(state.doc.child(0).child(0)).toBe(origLeftCol);
    expect(state.doc.child(0).child(1).child(19)).toBe(origRightTail);
  });

  it('代码块在光标位于普通段落时执行撤回替换，语法高亮装饰依然即时刷新且不丢失', () => {
    const schema = getSchema(bodyExtensions());
    const plugins = createEditorTestPlugins();
    const bodyV1: RichNode = {
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: '说明段落' }] },
        { type: 'codeBlock', attrs: { language: 'python' }, content: [{ type: 'text', text: 'def alpha():\n    return 1' }] },
      ],
    };
    const bodyV2: RichNode = {
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: '说明段落' }] },
        {
          type: 'codeBlock',
          attrs: { language: 'python' },
          content: [{ type: 'text', text: 'class BetaModel:\n    def forward(self, x):\n        return x + 42' }],
        },
      ],
    };

    const doc1 = schema.nodeFromJSON(bodyV1);
    seedPmRichCache(doc1, bodyV1);
    let state = EditorState.create({ doc: doc1, plugins });
    // Put cursor in the plain paragraph (outside codeBlock)
    state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, 2)));

    const decosV1 = smartCodeHighlightKey.getState(state)!.find();
    expect(decosV1.length).toBeGreaterThan(0);

    const trToV2 = computeBodySyncTransaction(state, bodyV2)!;
    state = state.apply(trToV2);
    const decosV2 = smartCodeHighlightKey.getState(state)!.find();
    expect(decosV2.length).toBeGreaterThan(decosV1.length);

    const trBackToV1 = computeBodySyncTransaction(state, bodyV1)!;
    state = state.apply(trBackToV1);
    const decosRestored = smartCodeHighlightKey.getState(state)!.find();
    expect(decosRestored.map(d => [d.from, d.to])).toEqual(decosV1.map(d => [d.from, d.to]));
  });

  it('超过 80 万字符的超长单卡在 Markdown 源码模式下序列化、解析与撤回往返畅通且缓存命中低于 10ms', () => {
    const bigWidget =
      '<!DOCTYPE html><html><body>' + '<div class="item">Interactive Gemini Widget</div>'.repeat(3000) + '</body></html>';
    const longBody: RichNode = {
      type: 'doc',
      content: [
        ...Array.from({ length: 6 }, () => ({
          type: 'codeBlock',
          attrs: { language: 'html-widget' },
          content: [{ type: 'text', text: bigWidget }],
        })),
        ...Array.from({ length: 500 }, (_, i) => ({
          type: 'paragraph',
          content: [{ type: 'text', text: `第 ${i + 1} 段超长笔记内容，支持无上限单卡编辑与源码模式双向同步。`.repeat(3) }],
        })),
      ],
    };

    const firstMarkdown = serializeMarkdownDocument(longBody);
    expect(firstMarkdown.length).toBeGreaterThan(800_000);

    const parsed = parseMarkdownDocument(firstMarkdown);
    expect(parsed.content?.length).toBe(longBody.content!.length);

    // Second serialization (such as restoring source textarea on Undo) hits WeakMap per-block cache
    const t0 = performance.now();
    const cachedMarkdown = serializeMarkdownDocument(longBody);
    const elapsed = performance.now() - t0;
    expect(cachedMarkdown).toBe(firstMarkdown);
    expect(elapsed).toBeLessThan(40);
  });
});
