import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { getSchema } from '@tiptap/core';
import { computeFlatTableScale, MIN_FLAT_TABLE_SCALE } from '../src/components/flat-table';
import { toggleBodyTableFlatAtPath } from '../src/components/RichContent';
import { bodyExtensions } from '../src/components/Editor';
import { validateBody } from '../src/domain/body';
import { autoCorrectLatexInput, evaluateLatexPreview } from '../src/domain/latex-preview';
import { parseMarkdownDocument, serializeMarkdownDocument } from '../src/domain/markdown-document';
import { markdownPaste } from '../src/domain/markdown-paste';
import type { RichNode } from '../src/domain/types';

describe('表格扁平化（单栏单行 + 论文式等比微缩）与悬浮公式编辑框', () => {
  it('扁平化比例计算：未超宽保持 100%，适度超宽等比微缩一屏看全，极端宽表保底不低于 62%', () => {
    expect(computeFlatTableScale(900, 720)).toBe(1);
    expect(computeFlatTableScale(900, 900.5)).toBe(1);
    expect(computeFlatTableScale(880, 1100)).toBeCloseTo(0.8, 4);
    expect(computeFlatTableScale(600, 2000)).toBe(MIN_FLAT_TABLE_SCALE);
  });

  it('浏览态一键切换表格扁平化状态，且 Markdown 源码通过 :::table flat 双向无损同步', () => {
    const schema = getSchema(bodyExtensions());
    const source = [
      ':::table flat',
      '| 词 x | 大模型目标 p(x) | 重采样分布 pres(x)（分子 ÷ 总缺口） |',
      '| :--- | :---: | ---: |',
      '| **A**（被低估） | $0.5$ | $0.2 \\div 0.3 = \\mathbf{2/3}$ |',
      ':::',
    ].join('\n');

    const body = parseMarkdownDocument(source);
    validateBody(body);
    expect(() => schema.nodeFromJSON(body).check()).not.toThrow();

    const table = body.content![0];
    expect(table.type).toBe('table');
    expect(table.attrs?.flat).toBe(true);

    const roundtrip = serializeMarkdownDocument(body);
    expect(roundtrip).not.toContain('qingtu-node-json');
    expect(roundtrip).toContain(':::table flat');
    expect(parseMarkdownDocument(roundtrip).content![0].attrs?.flat).toBe(true);

    // 浏览态点击「已扁平化」切回常规模式后，序列化回普通 GFM 表格
    toggleBodyTableFlatAtPath(body, [0], false);
    expect(body.content![0].attrs?.flat).toBe(false);
    const normalMd = serializeMarkdownDocument(body);
    expect(normalMd).not.toContain(':::table flat');
    expect(normalMd).not.toContain('qingtu-node-json');

    // 粘贴 :::table flat 同样保留扁平化标记
    const pasted = markdownPaste(source)!;
    expect(pasted).not.toBeNull();
    expect(pasted[0].attrs?.flat).toBe(true);
  });

  it('包含用户本人手动多行段落的扁平化表格同样合法且可无损保存与还原', () => {
    const schema = getSchema(bodyExtensions());
    const manualMultiLineFlatTable: RichNode = {
      type: 'doc',
      content: [
        {
          type: 'table',
          attrs: { flat: true },
          content: [
            {
              type: 'tableRow',
              content: [
                { type: 'tableHeader', attrs: { colspan: 1, rowspan: 1 }, content: [{ type: 'paragraph', content: [{ type: 'text', text: '项目' }] }] },
                { type: 'tableHeader', attrs: { colspan: 1, rowspan: 1 }, content: [{ type: 'paragraph', content: [{ type: 'text', text: '统计指标' }] }] },
              ],
            },
            {
              type: 'tableRow',
              content: [
                { type: 'tableCell', attrs: { colspan: 1, rowspan: 1 }, content: [{ type: 'paragraph', content: [{ type: 'text', text: '全词表合计' }] }] },
                {
                  type: 'tableCell',
                  attrs: { colspan: 1, rowspan: 1 },
                  content: [
                    { type: 'paragraph', content: [{ type: 'text', text: '总接受率 = 0.7' }] },
                    { type: 'paragraph', content: [{ type: 'text', text: '总拒绝率 = 0.3' }] },
                  ],
                },
              ],
            },
          ],
        },
      ],
    };

    validateBody(manualMultiLineFlatTable);
    expect(() => schema.nodeFromJSON(manualMultiLineFlatTable).check()).not.toThrow();
    const reparsed = parseMarkdownDocument(serializeMarkdownDocument(manualMultiLineFlatTable));
    expect(reparsed.content![0].attrs?.flat).toBe(true);
    expect(reparsed.content![0].content![1].content![1].content).toHaveLength(2);

    expect(() =>
      validateBody({
        ...manualMultiLineFlatTable,
        content: [{ ...manualMultiLineFlatTable.content![0], attrs: { flat: 'invalid' as unknown as boolean } }],
      })
    ).toThrow('扁平化');
  });

  it('样式不变量：默认表格自适应列宽且垂直居中，扁平化强制单行 nowrap，公式编辑改为悬浮框不内嵌撑开单元格', () => {
    const contentCss = readFileSync(resolve(__dirname, '../src/styles-content.css'), 'utf8');
    const editorCss = readFileSync(resolve(__dirname, '../src/styles-editor.css'), 'utf8');
    const mathViewTs = readFileSync(resolve(__dirname, '../src/components/math-node-view.ts'), 'utf8');

    expect(contentCss).toContain('table-layout:auto');
    expect(contentCss).toContain('vertical-align:middle');
    expect(contentCss).toContain('white-space:nowrap!important');
    expect(contentCss).toContain('top:0;left:0;right:auto');
    expect(contentCss).toContain('border-radius:6px 6px 6px 1.5px');

    expect(editorCss).toContain('.math-popover{position:fixed');
    expect(editorCss).toContain('.math-popover-grid{display:grid');
    expect(editorCss).not.toContain('.is-math-editing');
    expect(mathViewTs).toContain('qingtu-open-math-editor');
    expect(mathViewTs).not.toContain("createElement('textarea')");
  });

  it('LaTeX 中文输入法自适应纠错（、frac → \\frac）且保留 \\text 内的中文顿号，语法未完成时锁定预览不动', () => {
    // 1:1 等长替换，光标不跳动，且 \text{...} 内部中文顿号原样保留
    const raw = '、text｛第一轮被拒、重采样｝ + 、frac｛a｝｛b｝';
    const fixed = autoCorrectLatexInput(raw);
    expect(fixed.corrected).toBe(true);
    expect(fixed.text).toBe('\\text{第一轮被拒、重采样} + \\frac{a}{b}');
    expect(fixed.text.length).toBe(raw.length);

    // 正常含中文与下括号公式校验通过
    const ok = evaluateLatexPreview(
      '\\underbrace{P_{\\text{拒绝}} \\cdot p_{\\text{res}}(x)}_{\\text{第一轮被拒、重采样拿到 } x} = \\frac{1}{2}',
      false
    );
    expect(ok.valid).toBe(true);
    expect(ok.html).toContain('katex');

    // 输入到一半（单独顿号、\frac 缺参数、花括号未闭合、拼写错误 \frca）全部判定为未完成，冻结上一帧正确公式
    expect(evaluateLatexPreview('p(x) = 、', false).valid).toBe(false);
    expect(evaluateLatexPreview('p(x) = \\frac', false).valid).toBe(false);
    expect(evaluateLatexPreview('p(x) = \\frac{1}', false).valid).toBe(false);
    expect(evaluateLatexPreview('p(x) = \\frac{1}{2', false).valid).toBe(false);

    const typo = evaluateLatexPreview('\\frca{1}{2}', false);
    expect(typo.valid).toBe(false);
    expect(typo.errorMessage).toContain('\\frac');
  });
});
