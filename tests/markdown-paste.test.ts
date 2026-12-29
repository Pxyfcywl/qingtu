import {it,expect} from 'vitest';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {getSchema} from '@tiptap/core';
import {markdownPaste,tabularPaste} from '../src/domain/markdown-paste';
import {parseMarkdownDocument,serializeMarkdownDocument} from '../src/domain/markdown-document';
import {convertMathContent} from '../src/domain/math-text';
import {validateBody} from '../src/domain/body';
import {bodyExtensions} from '../src/components/Editor';
it('保留围栏代码语言、缩进和公式原文，转换相邻表格与单元格样式',()=>{
 const nodes=markdownPaste('```python\ndef add(x):\n    return "$literal$"\n```\n\n| 名称 | 结果 |\n| :--- | ---: |\n| **样例** | `$code$` |')!;
 expect(nodes[0]).toEqual({type:'codeBlock',attrs:{language:'python'},content:[{type:'text',text:'def add(x):\n    return "$literal$"'}]});
 expect(nodes[1].type).toBe('table');expect(nodes[1].content?.[0].content?.[1].attrs?.align).toBe('right');expect(nodes[1].content?.[1].content?.[0].content?.[0].content?.[0].marks?.[0].type).toBe('bold');expect(()=>validateBody({type:'doc',content:nodes})).not.toThrow();
});
it('混合标题与复杂 LaTeX 公式粘贴时完整保留 \\! 负间距与多个 \\underbrace 下标，不被当成斜体吞掉',()=>{
 const latex='p_k^d(x_k = v \\mid x_{\\le 0}, x_{k-1}) \\propto \\underbrace{\\exp\\!\\left(\\ell_{k,v}^{\\text{base}}\\right)}_{\\text{并行初稿倾向}} \\cdot \\underbrace{\\exp\\!\\left(b_{k,v}\\right)}_{\\text{前后词搭配倍率}}';
 const pasted=markdownPaste(`### 草稿分布建模\n\n成本 \\$100，行内 $a_{i,j} \\cdot b_{k,v}$：\n\n$$\n${latex}\n$$`)!;
 expect(pasted).not.toBeNull();
 const mathBlocks=pasted.filter(n=>n.type==='mathBlock');
 expect(mathBlocks).toHaveLength(1);
 expect(mathBlocks[0].attrs?.latex).toBe(latex);
 const inlinePara=pasted[1].content!;
 expect(inlinePara.find(n=>n.type==='mathInline')?.attrs?.latex).toBe('a_{i,j} \\cdot b_{k,v}');

 const editorCss=readFileSync(resolve(__dirname,'../src/styles-editor.css'),'utf8');
 const nodesCss=readFileSync(resolve(__dirname,'../src/styles-nodes.css'),'utf8');
 expect(editorCss).toContain('.math-block .math-live-preview{display:block;width:100%;overflow:visible}');
 expect(nodesCss).toContain('.math-block::-webkit-scrollbar{display:none}');
});
it('纯文本与独立公式不抢占原有粘贴，TSV 表格保留空单元格',()=>{
 expect(markdownPaste('普通文字 $x$')).toBeNull();expect(markdownPaste('$$\nx^2\n$$')).toBeNull();
 const table=tabularPaste('A\tB\n1\t\n');expect(table?.[0].content?.[1].content?.[1].content?.[0].content).toEqual([]);expect(()=>validateBody({type:'doc',content:table!})).not.toThrow();expect(tabularPaste('A\tB\n1')).toBeNull();
});
it('无效合并跨度和表格结构被拒绝',()=>{
 const table=tabularPaste('A\tB\n1\t2')!;table[0].content![0].content![0].attrs!.colspan=100000;expect(()=>validateBody({type:'doc',content:table})).toThrow('合并范围');
 expect(()=>validateBody({type:'doc',content:[{type:'table',content:[{type:'paragraph'}]}]})).toThrow('表格行');
});
it('直接复制粘贴 Gemini 网页常见的加粗行内代码（bold+code）、嵌套格式与复杂列表均能通过 ProseMirror Schema 校验且双向无损',()=>{
 const schema=getSchema(bodyExtensions());
 const cleanGeminiReply=[
  '### 模型结构拆解',
  '',
  '1. 核心投影层 **`mtp.fc`** 与注意力模块 *`mtp.layers.0`*、高亮标记 ==`<decision_marker>`== 以及文档链接 [`config.json`](https://example.com/config.json)。',
  '',
  '| 模块 | 关键张量 | 维度 |',
  '| :--- | :--- | ---: |',
  '| **右塔** | **`mtp.norm`** | $d = 4096$ |',
 ].join('\n');

 const cleanPasted=markdownPaste(cleanGeminiReply)!;
 expect(cleanPasted).not.toBeNull();
 validateBody({type:'doc',content:cleanPasted});
 expect(()=>schema.nodeFromJSON({type:'doc',content:cleanPasted}).check()).not.toThrow();

 // Markdown 全页源码模式双向往返同样不抛 bold,code 错误且不回退 JSON
 const serialized=serializeMarkdownDocument({type:'doc',content:cleanPasted});
 expect(serialized).toContain('**`mtp.fc`**');
 expect(serialized).toContain('**`mtp.norm`**');
 expect(serialized).not.toContain('qingtu-node-json');
 const reparsed=parseMarkdownDocument(serialized);
 expect(()=>schema.nodeFromJSON(reparsed).check()).not.toThrow();

 // 极端嵌套重复格式、上下标冲突、空列表项与列表首块代码同样合法不报错
 const edgeGeminiReply=[
  '1. **外层加粗包含 **重复加粗** 与 `$x_k$` 的复杂段落**，以及上下标互斥 ~a^b^~。',
  '2. ',
  '3. ```python',
  '   out = model(x)',
  '   ```',
 ].join('\n');
 const edgePasted=markdownPaste(edgeGeminiReply)!;
 validateBody({type:'doc',content:edgePasted});
 expect(()=>schema.nodeFromJSON({type:'doc',content:edgePasted}).check()).not.toThrow();
 expect(()=>schema.nodeFromJSON(parseMarkdownDocument(serializeMarkdownDocument({type:'doc',content:edgePasted}))).check()).not.toThrow();

 // 网页端直接拖选富文本 HTML（含 bold+code 及加粗包裹的块级公式）经过 MathClipboard 转换后同样合法
 const htmlConverted=convertMathContent([
  {
   type:'paragraph',
   content:[
    {type:'text',text:'mtp.fc',marks:[{type:'bold'},{type:'code'}]},
    {type:'text',text:'$$E = mc^2$$',marks:[{type:'bold'}]},
   ],
  },
 ]);
 expect(()=>schema.nodeFromJSON({type:'doc',content:htmlConverted}).check()).not.toThrow();
});
