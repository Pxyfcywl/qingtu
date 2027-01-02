import { describe, expect, it } from 'vitest';
import { getSchema } from '@tiptap/core';
import { EditorState, TextSelection } from '@tiptap/pm/state';
import {
  applyCommentToBody,
  COMMENT_COLORS,
  randomCommentColor,
  removeCommentFromBody,
  updateCommentInBody,
} from '../src/domain/comment';
import { validateBody } from '../src/domain/body';
import {
  isCommentDocEmpty,
  parseCommentMarkdown,
  serializeCommentMarkdown,
} from '../src/domain/comment-markdown';
import { parseMarkdownDocument, serializeMarkdownDocument } from '../src/domain/markdown-document';
import { markdownPaste } from '../src/domain/markdown-paste';
import { bodyExtensions } from '../src/components/Editor';
import {
  buildApplyCommentTr,
  buildRemoveCommentTr,
  buildUpdateCommentTr,
} from '../src/components/CommentExtension';
import { queuePendingBodyPaste, takePendingBodyPaste } from '../src/editing';
import type { RichNode } from '../src/domain/types';

describe('彩虹文字批注（数据模型、源码双向转换与编辑器事务）', () => {
  it('随机颜色仅从红橙黄绿青蓝紫 7 色中选取，且支持避免相邻同色', () => {
    for (const prev of COMMENT_COLORS) {
      for (let i = 0; i < 15; i++) {
        const picked = randomCommentColor(prev);
        expect(COMMENT_COLORS).toContain(picked);
        expect(picked).not.toBe(prev);
      }
    }
  });

  it('导图浏览态按切片添加、修改、删除批注，删除后保留原文并自动合并相邻文本节点', () => {
    const initial: RichNode = {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [{ type: 'text', text: '该调度器利用实时引擎吞吐量配置文件，仅将目标验证预算分配给预测' }],
        },
      ],
    };

    const withComment = applyCommentToBody(
      initial,
      [{ path: [0, 0], from: 6, to: 17 }],
      { id: 'cm_test01', text: 'vLLM 硬件预跑出的吞吐量表', color: 'yellow' }
    );

    const p1 = withComment.content![0].content!;
    expect(p1).toHaveLength(3);
    expect(p1[0].text).toBe('该调度器利用');
    expect(p1[0].marks).toBeUndefined();
    expect(p1[1].text).toBe('实时引擎吞吐量配置文件');
    expect(p1[1].marks).toEqual([
      {
        type: 'comment',
        attrs: { id: 'cm_test01', text: 'vLLM 硬件预跑出的吞吐量表', color: 'yellow' },
      },
    ]);
    expect(p1[2].text).toBe('，仅将目标验证预算分配给预测');

    const updated = updateCommentInBody(withComment, 'cm_test01', {
      text: '更新后的批注\n第二行补充',
      color: 'purple',
    });
    expect(updated.content![0].content![1].marks![0].attrs).toEqual({
      id: 'cm_test01',
      text: '更新后的批注\n第二行补充',
      color: 'purple',
    });

    const removed = removeCommentFromBody(updated, 'cm_test01');
    expect(removed.content![0].content).toEqual([
      { type: 'text', text: '该调度器利用实时引擎吞吐量配置文件，仅将目标验证预算分配给预测' },
    ]);
  });

  it('跨加粗等多格式片段的同一条批注可整体序列化为单一 Markdown 语法并无损往返', () => {
    const body: RichNode = {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: '参见文献 [1] 与 ' },
            {
              type: 'text',
              text: '开源链接',
              marks: [{ type: 'link', attrs: { href: 'https://example.com' } }],
            },
            { type: 'text', text: '，重点看' },
            {
              type: 'text',
              text: '实时',
              marks: [{ type: 'comment', attrs: { id: 'cm_multi', text: '第一行\n第二行 << 边界', color: 'cyan' } }],
            },
            {
              type: 'text',
              text: '引擎',
              marks: [
                { type: 'bold' },
                { type: 'comment', attrs: { id: 'cm_multi', text: '第一行\n第二行 << 边界', color: 'cyan' } },
              ],
            },
            {
              type: 'text',
              text: '配置',
              marks: [{ type: 'comment', attrs: { id: 'cm_multi', text: '第一行\n第二行 << 边界', color: 'cyan' } }],
            },
            { type: 'text', text: '的设计。' },
          ],
        },
      ],
    };

    const markdown = serializeMarkdownDocument(body);
    expect(markdown).not.toContain('qingtu-node-json');
    expect(markdown).toContain('[实时**引擎**配置]{>>cyan: 第一行\\n第二行 \\<\\< 边界<<}');

    const reparsed = parseMarkdownDocument(markdown);
    const spans = reparsed.content![0].content!;
    const fullText = spans.map(s => s.text ?? '').join('');
    expect(fullText).toBe('参见文献 [1] 与 开源链接，重点看实时引擎配置的设计。');

    const commented = spans.filter(s => s.marks?.some(m => m.type === 'comment'));
    expect(commented.map(s => s.text).join('')).toBe('实时引擎配置');
    const cm = commented[0].marks!.find(m => m.type === 'comment')!;
    expect(cm.attrs?.color).toBe('cyan');
    expect(cm.attrs?.text).toBe('第一行\n第二行 << 边界');
    expect(commented[1].marks?.some(m => m.type === 'bold')).toBe(true);
  });

  it('手写无颜色前缀的 [文字]{>>批注<<} 以及粘贴均能解析为合法的 7 色批注', () => {
    const parsed = parseMarkdownDocument('论文核心在 [置信度头]{>>用于估计前缀存活概率<<}。');
    const target = parsed.content![0].content!.find(n => n.text === '置信度头')!;
    const mark = target.marks?.find(m => m.type === 'comment');
    expect(mark).toBeDefined();
    expect(mark?.attrs?.text).toBe('用于估计前缀存活概率');
    expect(COMMENT_COLORS).toContain(mark?.attrs?.color);

    const pasted = markdownPaste('对比实验里 [StreamAPD-9B]{>>red: 开源基线最强项<<} 的表现');
    expect(pasted).not.toBeNull();
    const pastedSpan = pasted![0].content!.find(n => n.text === 'StreamAPD-9B')!;
    expect(pastedSpan.marks?.[0]).toMatchObject({
      type: 'comment',
      attrs: { color: 'red', text: '开源基线最强项' },
    });
  });

  it('编辑器内添加批注后在末尾继续打字不会把新字吸进批注（inclusive: false），且支持改与删', () => {
    const schema = getSchema(bodyExtensions());
    const doc = schema.nodeFromJSON({
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text: '调度器利用配置文件运行' }] }],
    });
    let state = EditorState.create({ doc });

    expect(state.doc.textBetween(6, 10)).toBe('配置文件');
    const applyTr = buildApplyCommentTr(state, 6, 10, {
      id: 'cm_ed1',
      text: '初始批注',
      color: 'green',
    });
    expect(applyTr).not.toBeNull();
    state = state.apply(applyTr!);

    // Move caret right after '配置文件' (pos 10) and simulate user typing '高效'
    state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, 10)));
    const activeStoredMarks = state.storedMarks ?? state.selection.$from.marks();
    expect(activeStoredMarks.some(m => m.type.name === 'comment')).toBe(false);
    state = state.apply(state.tr.insertText('高效', 10));

    const jsonAfterType = state.doc.toJSON() as RichNode;
    const pNodes = jsonAfterType.content![0].content!;
    const commentedText = pNodes
      .filter(n => n.marks?.some(m => m.type === 'comment'))
      .map(n => n.text)
      .join('');
    expect(commentedText).toBe('配置文件');
    expect(pNodes.map(n => n.text).join('')).toBe('调度器利用配置文件高效运行');

    const updateTr = buildUpdateCommentTr(state, 'cm_ed1', { text: '修改后的批注', color: 'blue' });
    expect(updateTr).not.toBeNull();
    state = state.apply(updateTr!);
    const updatedMark = (state.doc.toJSON() as RichNode).content![0].content!
      .find(n => n.text === '配置文件')!
      .marks!.find(m => m.type === 'comment')!;
    expect(updatedMark.attrs).toEqual({ id: 'cm_ed1', text: '修改后的批注', color: 'blue' });

    const removeTr = buildRemoveCommentTr(state, 'cm_ed1');
    expect(removeTr).not.toBeNull();
    state = state.apply(removeTr!);
    const afterRemove = state.doc.toJSON() as RichNode;
    expect(afterRemove.content![0].content!.some(n => n.marks?.some(m => m.type === 'comment'))).toBe(false);
    expect(afterRemove.content![0].content!.map(n => n.text).join('')).toBe('调度器利用配置文件高效运行');
  });

  it('校验器拦截非法颜色或空批注内容', () => {
    expect(() =>
      validateBody({
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            content: [{ type: 'text', text: '词句', marks: [{ type: 'comment', attrs: { id: 'c1', text: '   ', color: 'red' } }] }],
          },
        ],
      })
    ).toThrow('批注内容无效');

    expect(() =>
      validateBody({
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            content: [{ type: 'text', text: '词句', marks: [{ type: 'comment', attrs: { id: 'c1', text: '有效', color: 'magenta' } }] }],
          },
        ],
      })
    ).toThrow('批注颜色无效');
  });

  it('浏览态右键粘贴队列在编辑器挂载后单次消费且不残留', () => {
    queuePendingBodyPaste('node-card-1', '来自剪贴板的段落');
    expect(takePendingBodyPaste('node-card-1')).toBe('来自剪贴板的段落');
    expect(takePendingBodyPaste('node-card-1')).toBeUndefined();
  });

  it('评论内容支持完整 Markdown（粗体、代码、LaTeX 公式、多级列表、待办、代码块）无损解析与序列化，且绝不残留 qingtu-node-json', () => {
    const mdComment = [
      '通常取 $\\frac{2}{3}$ 标准 **FFN** 的 `intermediate_size`（见 ==SwiGLU==）：',
      '',
      '- [ ] 核对 $W_{\\mathrm{gate}} \\in \\mathbb{R}^{d \\times I}$ 梯度 $\\nabla x$',
      '- [x] 验证计算量守恒',
      '',
      '```python',
      'hidden_dim = int(2 * 4 * d / 3)',
      '```',
    ].join('\n');

    const parsedComment = parseCommentMarkdown(mdComment);
    expect(isCommentDocEmpty(parsedComment)).toBe(false);

    const roundTrippedComment = serializeCommentMarkdown(parsedComment);
    expect(roundTrippedComment).not.toContain('qingtu-node-json');
    expect(roundTrippedComment).toContain('$\\frac{2}{3}$');
    expect(roundTrippedComment).toContain('**FFN**');
    expect(roundTrippedComment).toContain('`intermediate_size`');
    expect(roundTrippedComment).toContain('==SwiGLU==');
    expect(roundTrippedComment).toContain('- [ ] 核对');
    expect(roundTrippedComment).toContain('```python');

    // Embed inside outer document comment mark and round-trip through full document Markdown!
    const hostDoc: RichNode = {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: '但它的' },
            {
              type: 'text',
              text: '中间维度会被缩小',
              marks: [{ type: 'comment', attrs: { id: 'cm_md1', text: roundTrippedComment, color: 'green' } }],
            },
            { type: 'text', text: '以平衡参数量。' },
          ],
        },
      ],
    };

    const fullDocMd = serializeMarkdownDocument(hostDoc);
    expect(fullDocMd).not.toContain('qingtu-node-json');
    const reparsedHost = parseMarkdownDocument(fullDocMd);
    const span = reparsedHost.content![0].content!.find(n => n.text === '中间维度会被缩小')!;
    const mark = span.marks!.find(m => m.type === 'comment')!;
    expect(mark.attrs?.color).toBe('green');
    expect(mark.attrs?.text).toBe(roundTrippedComment);

    // Empty paragraphs or edge-spaced bold never emit qingtu-node-json
    expect(isCommentDocEmpty({ type: 'doc', content: [{ type: 'paragraph' }] })).toBe(true);
    expect(serializeCommentMarkdown({ type: 'doc', content: [{ type: 'paragraph' }] })).toBe('');
    const edgeSpaced: RichNode = {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [{ type: 'text', text: ' 粗体词 ', marks: [{ type: 'bold' }] }],
        },
        { type: 'paragraph' },
      ],
    };
    expect(serializeCommentMarkdown(edgeSpaced)).toBe('**粗体词**');
  });
});
