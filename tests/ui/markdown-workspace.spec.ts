import {test,expect,type Page} from './legacy-fixture';
import katex from 'katex';
const card=(page:Page)=>page.locator('.node-card').filter({has:page.getByText('勾股定理',{exact:true})});
async function open(page:Page){await page.goto('/');await card(page).getByRole('button',{name:'全页编辑卡片',exact:true}).click();await expect(page.getByRole('region',{name:'Markdown 全页编辑'})).toBeVisible();await expect(page.locator('.markdown-workspace [contenteditable=true]')).toBeVisible();}
const content='# 学习方法\n\n开头的说明。\n\n:::columns 3:2\n:::column\n## 核心原则\n\n- 主动回忆\n- 间隔练习\n:::column\n## 实践步骤\n\n1. 明确目标\n2. 完成练习\n:::\n\n## 每周复盘\n\n每周日整理本周收获。\n\n$$\na^2+b^2=c^2\n$$\n\n```mermaid\nflowchart LR\n A --> B\n```';
async function source(page:Page){await page.getByRole('button',{name:'源码',exact:true}).click();return page.getByRole('textbox',{name:'Markdown 源码'});}

test('卡片独立标签、顶部入口及原有双栏媒体保留',async({page})=>{
 await open(page);await expect(page.locator('.markdown-tab.active')).toContainText('勾股定理 · Markdown');await expect(page.locator('.react-flow')).toHaveCount(0);
 const editor=page.locator('.markdown-workspace [contenteditable=true]');await expect(editor.locator('[data-columns]')).toHaveCount(1);await expect(editor.locator('.editor-asset')).toHaveCount(1);
 const field=await source(page);await expect(field).toContainText(':::columns 3:2');await expect(field).toContainText('qingtu-node-json');await field.fill((await field.inputValue())+'\n\n保留媒体并追加正文');
 await expect(page.locator('.markdown-source-error')).toHaveCount(0);await page.getByRole('button',{name:'返回导图',exact:true}).click();await expect(card(page)).toContainText('保留媒体并追加正文');
 await card(page).locator('.card-header').click();await page.getByRole('button',{name:'Markdown 全页编辑',exact:true}).click();await page.getByRole('button',{name:'即时编辑',exact:true}).click();await expect(page.locator('.markdown-workspace .editor-asset')).toHaveCount(1);
});
test('源码修改同步回卡片，保存重载保留双栏公式和 Mermaid',async({page})=>{
 await open(page);const field=await source(page);await field.fill(content);await page.getByRole('button',{name:'分屏',exact:true}).click();
 await expect(page.locator('.markdown-preview h1')).toHaveText('学习方法');await expect(page.locator('.markdown-preview .rich-columns')).toHaveAttribute('data-ratio','3:2');await expect(page.locator('.markdown-preview .katex')).toHaveCount(1);
 await expect(page.locator('.markdown-preview .diagram-surface svg')).toHaveCount(1);await page.getByRole('button',{name:'返回导图',exact:true}).click();
 await expect(card(page)).toContainText('主动回忆');await page.keyboard.press('Control+s');await expect(page.locator('.save-indicator')).toContainText('已保存');await page.reload();
 await expect(card(page).locator('.rich-columns')).toHaveAttribute('data-ratio','3:2');await expect(card(page)).toContainText('每周日整理本周收获');await expect(card(page).locator('.katex')).toHaveCount(1);await expect(page.getByRole('alert')).toHaveCount(0);
});
test('即时编辑、双栏工具、源码互相同步，撤销重做回到对应正文',async({page})=>{
 await open(page);const field=await source(page);await field.fill(content);await page.getByRole('button',{name:'即时编辑',exact:true}).click();
 const editor=page.locator('.markdown-workspace [contenteditable=true]');await editor.locator('h1').click();await page.keyboard.press('End');await page.keyboard.type(' updated');await expect(editor.locator('h1')).toHaveText('学习方法 updated');
 await page.keyboard.press('Control+z');await expect(editor.locator('h1')).toHaveText('学习方法');await page.keyboard.press('Control+Shift+z');await expect(editor.locator('h1')).toHaveText('学习方法 updated');
 const next=await source(page);await expect(next).toContainText('# 学习方法 updated');await next.press('Control+/');await expect(editor).toBeVisible();await editor.locator('[data-column] p').first().click();
 await page.getByRole('button',{name:'切换双栏比例',exact:true}).click();await expect(editor.locator('[data-columns]')).toHaveAttribute('data-ratio','1:1');
});
test('未完成双栏不覆盖正文且阻止离页，补全后可关闭标签',async({page})=>{
 await open(page);const field=await source(page);await field.fill('安全正文');await field.fill(':::columns 3:2\n:::column\n尚未完成');
 await expect(page.locator('.markdown-source-error')).toContainText('双栏尚未结束');await page.getByRole('button',{name:'返回导图',exact:true}).click();await expect(field).toBeVisible();
 await expect(page.getByRole('alert')).toContainText('尚未结束');await page.locator('.home-tab').click();await expect(field).toBeVisible();
 await field.fill('已补全正文');await page.getByRole('button',{name:'关闭 Markdown 勾股定理',exact:true}).click();await expect(page.locator('.markdown-workspace')).toHaveCount(0);await expect(card(page)).toContainText('已补全正文');
});
test('多个卡片的标签独立，切换导图与首页不会串改',async({page})=>{
 await open(page);await (await source(page)).fill('第一张卡片的独立正文');await page.getByRole('button',{name:'返回导图',exact:true}).click();
 const other=page.locator('.node-card').filter({has:page.getByText('三角函数',{exact:true})});await other.getByRole('button',{name:'全页编辑卡片',exact:true}).click();await (await source(page)).fill('第二张卡片的独立正文');
 await page.getByRole('button',{name:'切换 Markdown 勾股定理',exact:true}).click();await page.getByRole('button',{name:'即时编辑',exact:true}).click();await expect(page.locator('.markdown-workspace [contenteditable=true]')).toContainText('第一张卡片的独立正文');
 await page.locator('.home-tab').click();await expect(page.locator('.library-home')).toBeVisible();await page.getByRole('button',{name:'切换 Markdown 三角函数',exact:true}).click();await page.getByRole('button',{name:'即时编辑',exact:true}).click();await expect(page.locator('.markdown-workspace [contenteditable=true]')).toContainText('第二张卡片的独立正文');
});
test('源码输入法完成后提交，编辑长文可滚动，大纲可导航',async({page})=>{
 await open(page);const field=await source(page);await field.fill(content);await field.dispatchEvent('compositionstart');await field.fill(content+'\n\n输入法文字');
 await page.getByRole('button',{name:'返回导图',exact:true}).click();await expect(field).toBeVisible();await field.dispatchEvent('compositionend');await page.getByRole('button',{name:'即时编辑',exact:true}).click();
 const editor=page.locator('.markdown-workspace [contenteditable=true]');await expect(editor).toContainText('输入法文字');
 await editor.evaluate(el=>(el as any).editor.commands.setContent({type:'doc',content:[{type:'heading',attrs:{level:1},content:[{type:'text',text:'顶部'}]},...Array.from({length:65},(_,i)=>({type:'paragraph',content:[{type:'text',text:'长文段落 '+i}]})),{type:'heading',attrs:{level:2},content:[{type:'text',text:'末尾'}]}]}));
 await page.locator('.markdown-outline').getByRole('button',{name:'末尾',exact:true}).click();await expect(editor.locator('h2')).toBeInViewport();await page.screenshot({path:'test-results/markdown-workspace-long.png'});
 await page.getByRole('button',{name:'切换本文大纲',exact:true}).click();await expect(page.locator('.markdown-outline')).toHaveCount(0);
});
test('跨导图返回卡片标签，继续编辑的是原卡片',async({page})=>{
 await open(page);await (await source(page)).fill('跨导图之前的正文');await page.getByRole('button',{name:'新建思维导图',exact:true}).click();await expect(page.locator('.root-node')).toBeVisible();
 await page.getByRole('button',{name:'切换 Markdown 勾股定理',exact:true}).click();await page.getByRole('button',{name:'即时编辑',exact:true}).click();await expect(page.locator('.markdown-workspace [contenteditable=true]')).toContainText('跨导图之前的正文');
 await (await source(page)).fill('跨导图之后的正文');await page.getByRole('button',{name:'返回导图',exact:true}).click();await expect(card(page)).toContainText('跨导图之后的正文');
});
test('编辑导航合并到主导航栏，删除重复标题行且窄窗口不重叠',async({page})=>{
 await open(page);await (await source(page)).fill(content);await page.getByRole('button',{name:'即时编辑',exact:true}).click();
 await expect(page.locator('.markdown-workspace-bar,.markdown-breadcrumb')).toHaveCount(0);
 for(const width of [1440,1100,900]){
  await page.setViewportSize({width,height:920});
  await expect(page.locator('.topbar').getByRole('button',{name:'即时编辑',exact:true})).toBeVisible();
  const layout=await page.evaluate(()=>{
   const bounds=(selector:string)=>document.querySelector(selector)!.getBoundingClientRect();
   const header=bounds('.topbar'),controls=bounds('.markdown-navigation-controls'),save=bounds('.save-indicator'),undo=bounds('.topbar [aria-label="撤销 Ctrl+Z"]'),format=bounds('.markdown-format-tools');
   return {height:header.height,extraRow:format.top-header.bottom,leftGap:controls.left-save.right,rightGap:undo.left-controls.right,overflow:document.documentElement.scrollWidth-innerWidth};
  });
  expect(layout.height).toBe(56);expect(Math.abs(layout.extraRow)).toBeLessThan(1);expect(layout.leftGap).toBeGreaterThanOrEqual(0);expect(layout.rightGap).toBeGreaterThanOrEqual(0);expect(layout.overflow).toBeLessThanOrEqual(0);
  await expect(page.locator('.markdown-workspace .editor-hint,.markdown-workspace-footer')).toHaveCount(0);
  expect(await page.locator('.markdown-workspace .tiptap').evaluate(el=>Math.abs((el.closest('.markdown-editor-scroll')??el.parentElement!).getBoundingClientRect().bottom-innerHeight))).toBeLessThan(1);
 }
 await page.locator('.topbar').getByRole('button',{name:'源码',exact:true}).click();await expect(page.getByRole('textbox',{name:'Markdown 源码'})).toContainText('学习方法');
 expect(await page.getByRole('textbox',{name:'Markdown 源码'}).evaluate(el=>Math.abs(el.getBoundingClientRect().bottom-innerHeight))).toBeLessThan(1);
 await page.locator('.topbar').getByRole('button',{name:'分屏',exact:true}).click();await expect(page.locator('.markdown-preview h1')).toHaveText('学习方法');
 expect(await page.locator('.markdown-preview').evaluate(el=>Math.abs(el.getBoundingClientRect().bottom-innerHeight))).toBeLessThan(1);
 await page.locator('.topbar').getByRole('button',{name:'切换本文大纲'}).click();await expect(page.locator('.markdown-outline')).toHaveCount(0);
 await page.locator('.topbar').getByRole('button',{name:'返回导图',exact:true}).click();await expect(card(page)).toContainText('主动回忆');await expect(page.locator('.markdown-navigation-controls')).toHaveCount(0);
});
test('顶部固定内置标题一双向同步节点与标签名称，且多级有序列表紧凑缩进不浪费空间',async({page})=>{
 await open(page);
 const titleInput=page.getByRole('textbox',{name:'标题一'});
 await expect(titleInput).toBeVisible();
 await expect(titleInput).toHaveValue('勾股定理');

 // 修改标题一实时同步顶部标签页，并支持撤销/重做与回车跳入正文
 await titleInput.fill('勾股定理与直角边换算');
 await expect(page.locator('.markdown-tab.active')).toContainText('勾股定理与直角边换算 · Markdown');
 await titleInput.press('Control+z');
 await expect(titleInput).toHaveValue('勾股定理');
 await titleInput.press('Control+Shift+z');
 await expect(titleInput).toHaveValue('勾股定理与直角边换算');
 await titleInput.press('Enter');
 const editor=page.locator('.markdown-workspace [contenteditable=true]');
 await expect(editor).toBeFocused();

 // 验证普通段落与 1. / 1.1 / 1.1.1 多级有序列表的紧凑缩进几何关系
 await editor.evaluate(el=>(el as any).editor.commands.setContent({
  type:'doc',
  content:[
   {type:'paragraph',content:[{type:'text',text:'111'}]},
   {type:'orderedList',content:[{
    type:'listItem',
    content:[
     {type:'paragraph',content:[{type:'text',text:'111'}]},
     {type:'orderedList',content:[{
      type:'listItem',
      content:[
       {type:'paragraph',content:[{type:'text',text:'111'}]},
       {type:'orderedList',content:[{
        type:'listItem',
        content:[{type:'paragraph',content:[{type:'text',text:'111'}]}],
       }]},
      ],
     }]},
    ],
   }]},
  ],
 }));
 const metrics=await editor.evaluate(root=>{
  const baseLeft=root.querySelector(':scope > p')!.getBoundingClientRect().left;
  const li1=root.querySelector('li[data-list-number="1."]')!;
  const li2=root.querySelector('li[data-list-number="1.1"]')!;
  const li3=root.querySelector('li[data-list-number="1.1.1"]')!;
  const p1Left=li1.querySelector(':scope > p')!.getBoundingClientRect().left-baseLeft;
  const p2Left=li2.querySelector(':scope > p')!.getBoundingClientRect().left-baseLeft;
  const p3Left=li3.querySelector(':scope > p')!.getBoundingClientRect().left-baseLeft;
  const num1Left=li1.getBoundingClientRect().left-baseLeft;
  const num2Left=li2.getBoundingClientRect().left-baseLeft;
  const num3Left=li3.getBoundingClientRect().left-baseLeft;
  return {num1Left,num2Left,num3Left,p1Left,p2Left,p3Left};
 });
 // 1. 首层编号与上方普通段落左边缘对齐，不再悬空缩进 30+px
 expect(Math.abs(metrics.num1Left)).toBeLessThanOrEqual(2);
 expect(metrics.p1Left).toBeGreaterThanOrEqual(20);
 expect(metrics.p1Left).toBeLessThanOrEqual(30);
 // 2. 二级 1.1 与三级 1.1.1 紧凑递进，远小于旧版 112px / 168px
 expect(metrics.num2Left).toBeGreaterThanOrEqual(14);
 expect(metrics.num2Left).toBeLessThanOrEqual(22);
 expect(metrics.p2Left).toBeLessThanOrEqual(56);
 expect(metrics.p3Left).toBeLessThanOrEqual(88);

 // 返回导图后卡片标题已同步更新为标题一的新名字
 await page.getByRole('button',{name:'返回导图',exact:true}).click();
 await expect(page.locator('.node-card').filter({has:page.getByText('勾股定理与直角边换算',{exact:true})})).toBeVisible();
});

test('飞书/语雀式代码块：外部语言头粘贴不分离、一键美化/压缩、自动换行、两段式全选与内部复制粘贴纯文本',async({page})=>{
 await open(page);
 const editor=page.locator('.markdown-workspace [contenteditable=true]');
 await editor.evaluate(el=>(el as any).editor.commands.setContent({
  type:'doc',
  content:[{type:'paragraph',content:[{type:'text',text:'前置说明段落'}]}],
 }));

 const sampleJson='{"id": 0, "conversations": [{"role": "user", "content": "1+1等于几？"}, {"role": "assistant", "content": "等于2。"}]}';
 // 1. 模拟从 Gemini / 网页复制代码块：语言栏 text 带有 monospace pre 样式，而代码体使用 Google Sans Code 或独立 div
 const brokenWebHtml=`<div class="code-header" style="font-family:Roboto Mono,monospace;white-space:pre">text<button>复制代码</button></div><div style="font-family:'Google Sans Code',sans-serif;white-space:pre-wrap">${sampleJson}</div>`;
 await editor.evaluate((el,{text,html})=>{
  const ed=(el as any).editor;
  ed.commands.focus('end');
  const data=new DataTransfer();
  data.setData('text/plain',`text\n${text}`);
  data.setData('text/html',html);
  el.dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}));
 },{text:sampleJson,html:brokenWebHtml});

 // 语言名 text 进入代码块语言栏，正文完整留在代码块内，绝不分离成 text 代码块 + 下方散落文字
 await expect(editor.locator('pre')).toHaveCount(1);
 await expect(editor.locator('pre')).toHaveText(sampleJson);
 await expect(editor.locator('.code-block-lang-select')).toHaveValue('text');

 // 2. 默认开启自动换行（data-wrap="true"），顶栏支持一键切换横向滚动
 await expect(editor.locator('pre')).toHaveAttribute('data-wrap','true');
 await editor.getByRole('button',{name:'切换为横向滚动'}).click();
 await expect(editor.locator('pre')).toHaveAttribute('data-wrap','false');
 await editor.getByRole('button',{name:'开启自动换行'}).click();
 await expect(editor.locator('pre')).toHaveAttribute('data-wrap','true');

 // 3. 顶栏「美化格式 / 压缩单行」一键展开标准多行缩进打印并可压缩还原
 await editor.getByRole('button',{name:'美化格式'}).click();
 await expect(editor.locator('pre')).toContainText('\n  "id": 0,\n  "conversations": [');
 await editor.getByRole('button',{name:'压缩单行'}).click();
 await expect(editor.locator('pre')).toHaveText(sampleJson);

 // 4. 代码块内两段式全选：第一次 Mod+A 仅全选当前代码块，第二次 Mod+A 才扩展到整篇文档
 const modA=process.platform==='darwin'?'Meta+a':'Control+a';
 await editor.locator('pre').click();
 await page.keyboard.press(modA);
 const firstSelect=await editor.evaluate(el=>{
  const s=(el as any).editor.state;
  return s.doc.textBetween(s.selection.from,s.selection.to,'\n','\n');
 });
 expect(firstSelect).toBe(sampleJson);

 await page.keyboard.press(modA);
 const secondSelect=await editor.evaluate(el=>{
  const s=(el as any).editor.state;
  return s.doc.textBetween(s.selection.from,s.selection.to,'\n','\n');
 });
 expect(secondSelect).toContain('前置说明段落');
 expect(secondSelect).toContain(sampleJson);

 // 5. 从代码块内部复制（⌘C / 顶栏全选复制）再粘贴到普通段落，变为纯文本文字而非新代码块
 await editor.getByRole('button',{name:'全选代码'}).click();
 const copiedPayload=await editor.evaluate(el=>{
  const data=new DataTransfer();
  el.dispatchEvent(new ClipboardEvent('copy',{clipboardData:data,bubbles:true,cancelable:true}));
  return {
   plain:data.getData('text/plain'),
   html:data.getData('text/html'),
   marker:data.getData('application/x-qingtu-code-plain'),
  };
 });
 expect(copiedPayload.plain).toBe(sampleJson);
 expect(copiedPayload.html).toBe('');
 expect(copiedPayload.marker).toBe('1');

 // 在代码块下方新建普通段落并粘贴，验证粘贴为普通文字且代码块数量仍为 1
 await editor.evaluate((el,payload)=>{
  const ed=(el as any).editor;
  ed.commands.insertContentAt(ed.state.doc.content.size,{type:'paragraph',content:[{type:'text',text:'粘贴为文字：'}]});
  ed.commands.focus('end');
  const data=new DataTransfer();
  data.setData('text/plain',payload.plain);
  data.setData('application/x-qingtu-code-plain',payload.marker);
  el.dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}));
 },copiedPayload);

 await expect(editor.locator('pre')).toHaveCount(1);
 await expect(editor.locator('p').last()).toContainText(`粘贴为文字：${sampleJson}`);
});

test('全应用编辑区与标题栏关闭系统英文自动拼写更正（dspark 不变 Spark），仅公式弹窗保留中文输入法语法纠错',async({page})=>{
 await open(page);
 const titleInput=page.getByRole('textbox',{name:'标题一'});
 const editor=page.locator('.markdown-workspace [contenteditable=true]');

 await expect(titleInput).toHaveAttribute('spellcheck','false');
 await expect(titleInput).toHaveAttribute('autocorrect','off');
 await expect(titleInput).toHaveAttribute('autocapitalize','off');
 await expect(editor).toHaveAttribute('spellcheck','false');
 await expect(editor).toHaveAttribute('autocorrect','off');
 await expect(editor).toHaveAttribute('autocapitalize','off');

 // 正文中输入 Ckpt_trainer 与 dspark，模拟系统拼写器触发 insertReplacementText ("Spark") 应被拦截
 await editor.evaluate(el=>(el as any).editor.commands.setContent({
  type:'doc',
  content:[
   {type:'paragraph',content:[{type:'text',text:'Ckpt_trainer'}]},
   {type:'paragraph',content:[{type:'text',text:'dspark'}]},
   {type:'paragraph',content:[{type:'mathInline',attrs:{latex:'x'}}]},
  ],
 }));
 const blocked=await editor.evaluate(el=>{
  const ev=new InputEvent('beforeinput',{
   bubbles:true,
   cancelable:true,
   inputType:'insertReplacementText',
   data:'Spark',
  });
  el.dispatchEvent(ev);
  return ev.defaultPrevented;
 });
 expect(blocked).toBe(true);
 await expect(editor.locator('p').nth(1)).toHaveText('dspark');

 // 公式弹窗自身同样关闭系统英文拼写检查，但完整保留中文输入法 LaTeX 语法纠错（、frac -> \frac）
 await editor.locator('.math-inline').click();
 const mathInput=page.getByRole('textbox',{name:'LaTeX 公式'});
 await expect(mathInput).toBeVisible();
 await expect(mathInput).toHaveAttribute('spellcheck','false');
 await expect(mathInput).toHaveAttribute('autocorrect','off');
 await expect(mathInput).toHaveAttribute('autocapitalize','off');
 await mathInput.fill('、frac｛a｝｛b｝');
 await expect(mathInput).toHaveValue('\\frac{a}{b}');
});

test('手动拖选复制 Gemini / ChatGPT / DeepSeek 网页无 annotation 的 KaTeX 视觉 DOM 与裸片段均可精准还原为可编辑 LaTeX 公式',async({page})=>{
 await open(page);
 const editor=page.locator('.markdown-workspace [contenteditable=true]');
 await editor.evaluate(el=>(el as any).editor.commands.setContent({type:'doc',content:[{type:'paragraph'}]}));

 // 1. 模拟 Gemini 整段拖选（无 <annotation>、仅 output:"html" 的 KaTeX 视觉层）：
 //    包含块级公式 z_k = z_k^{\text{base}} + W_2\big(W_1[x_{k-1}]\big) + 行内代码 + 行内公式 h_k
 const displayHtml=katex.renderToString('z_k = z_k^{\\text{base}} + W_2\\big(W_1[x_{k-1}]\\big)',{
  output:'html',
  displayMode:true,
 });
 const inlineHk=katex.renderToString('h_k',{output:'html',displayMode:false});
 const geminiHtml=`<p>它做的核心计算只有一步加法：</p>${displayHtml}<p>多加了一个结合主干特征 ${inlineHk} 的门控与 <code>GatedMarkovHead</code>。</p>`;
 await editor.evaluate((el,html)=>{
  const data=new DataTransfer();
  data.setData('text/plain','它做的核心计算只有一步加法：\nzk=zkbase+W2(W1[xk−1])\n多加了一个结合主干特征 hk 的门控与 GatedMarkovHead。');
  data.setData('text/html',html);
  el.dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}));
 },geminiHtml);

 await expect(editor.locator('.math-block')).toHaveCount(1);
 await expect(editor.locator('.math-inline')).toHaveCount(1);

 const extracted=await editor.evaluate(el=>{
  const doc=(el as any).editor.state.doc.toJSON();
  const blockNode=doc.content.find((n:any)=>n.type==='mathBlock');
  const allInlines:string[]=[];
  const walk=(n:any)=>{
   if(n.type==='mathInline')allInlines.push(n.attrs.latex);
   (n.content??[]).forEach(walk);
  };
  walk(doc);
  return {blockLatex:blockNode?.attrs?.latex,allInlines};
 });
 expect(extracted.blockLatex).toBe('z_k = z_k^{\\text{base}} + W_2\\big(W_1[x_{k-1}]\\big)');
 expect(extracted.allInlines).toEqual(['h_k']);

 // 2. 模拟在 ChatGPT / DeepSeek 网页端仅用鼠标从左到右手动框选单条复杂公式内部（选区落在 .katex-html 的裸 .base 子节点上，丢失外层 .katex 与 <annotation>）
 const fullComplexHtml=katex.renderToString('\\sum_{i=1}^{N} \\frac{\\exp(\\ell_{k,v}^{\\text{base}})}{\\sqrt{d_k}}',{
  output:'htmlAndMathml',
  displayMode:true,
 });
 await editor.evaluate((el,fullHtml)=>{
  const ed=(el as any).editor;
  ed.commands.setContent({type:'doc',content:[{type:'paragraph'}]});
  const host=document.createElement('div');
  host.innerHTML=fullHtml;
  const katexHtmlOnly=host.querySelector('.katex-html')!;
  // 模拟浏览器选区仅克隆了 .katex-html 内部的裸 span.base 节点（完全不包含 .katex-mathml / annotation）
  const bareBasesHtml=katexHtmlOnly.innerHTML;
  const data=new DataTransfer();
  data.setData('text/plain','∑i=1N exp(ℓk,vbase)/√dk');
  data.setData('text/html',bareBasesHtml);
  el.dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}));
 },fullComplexHtml);

 const bareLatex=await editor.evaluate(el=>{
  const doc=(el as any).editor.state.doc.toJSON();
  let found='';
  const walk=(n:any)=>{
   if(n.type==='mathBlock'||n.type==='mathInline')found=n.attrs.latex;
   (n.content??[]).forEach(walk);
  };
  walk(doc);
  return found;
 });
 expect(bareLatex).toBe('\\sum_{i=1}^N \\frac{\\exp(\\ell_{k,v}^{\\text{base}})}{\\sqrt{d_k}}');

 // 3. 模拟无 annotation 的纯 MathML (<math>) 公式粘贴（如 MathJax v3 / Safari），同样还原为标准 LaTeX
 await editor.evaluate(el=>{
  const ed=(el as any).editor;
  ed.commands.setContent({type:'doc',content:[{type:'paragraph'}]});
  const mathml='<math display="block"><mfrac><msub><mi>x</mi><mn>1</mn></msub><msqrt><mi>n</mi></msqrt></mfrac></math>';
  const data=new DataTransfer();
  data.setData('text/plain','x1/√n');
  data.setData('text/html',mathml);
  el.dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}));
 });
 const mathmlLatex=await editor.evaluate(el=>(el as any).editor.state.doc.toJSON().content.find((n:any)=>n.type==='mathBlock')?.attrs?.latex);
 expect(mathmlLatex).toBe('\\frac{x_1}{\\sqrt{n}}');
});
