import {test,expect,type Page} from './legacy-fixture';
const norm=String.raw`\rho(A)\le\|A\|`,error=String.raw`\boxed{\frac{\|\delta x\|}{\|x\|}\le\frac{\kappa}{1-\kappa\varepsilon_A}(\varepsilon_A+\varepsilon_b)}`;
async function open(page:Page){
  await page.goto('/');const card=page.locator('.node-card').filter({has:page.getByText('勾股定理',{exact:true})});
  await card.getByRole('button',{name:'全页编辑卡片',exact:true}).click();
  const editor=page.locator('[contenteditable=true]');await expect(editor).toBeVisible();
  await editor.evaluate(el=>(el as any).editor.commands.setContent({type:'doc',content:[{type:'paragraph'}]}));return editor;
}
async function paste(page:Page,html:string,withFile=false){
  await page.locator('[contenteditable=true]').evaluate(async(el,{html,withFile})=>{
    const data=new DataTransfer();data.setData('text/html',html);data.setData('text/plain','7. 方程组的误差估计 重复字形');
    if(withFile)data.items.add(new File([await (await fetch('/demo/triangle.png')).blob()],'图.png',{type:'image/png'}));
    el.dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}));
  },{html,withFile});
}
const tex=(latex:string,block=false)=>`<span class="${block?'katex-display':'katex'}"><math><semantics><annotation encoding="application/x-tex">${latex}</annotation></semantics></math><span class="katex-html">重复字形</span></span>`;
test('带编号的网页公式优先保留 HTML，短行内公式无滚动条',async({page})=>{
  const editor=await open(page);await paste(page,`<h3>7. 方程组的误差估计</h3><p><strong>优先背：</strong>${tex(norm)}，正规矩阵的 ${tex(String.raw`\rho(A)=\|A\|_2`)}。</p>${tex(error,true)}`);
  await expect(editor.locator('.katex')).toHaveCount(3);await expect(editor).not.toContainText('重复字形');await expect(editor.locator('strong')).toHaveText('优先背：');
  expect(await editor.locator('annotation').allTextContents()).toEqual([norm,String.raw`\rho(A)=\|A\|_2`,error]);
  expect(await editor.locator('.math-inline .math-live-preview').evaluateAll(els=>els.every(el=>getComputedStyle(el).overflowX==='visible'))).toBe(true);
  await page.screenshot({path:'releases/0.1.25/公式粘贴预览.png'});
  await page.keyboard.press('Control+s');await page.getByRole('button',{name:'返回导图',exact:true}).click();await page.reload();
  const card=page.locator('.node-card').filter({has:page.getByText('勾股定理',{exact:true})});await expect(card.locator('.katex')).toHaveCount(3);
  expect(await card.locator('annotation').allTextContents()).toEqual([norm,String.raw`\rho(A)=\|A\|_2`,error]);
});
test('正文、公式和剪贴板图片按原顺序粘贴且可保存重载',async({page})=>{
  const editor=await open(page);await paste(page,`<p>图片前 ${tex(norm)}</p><img src="file:///clipboard.png" alt="示意图"><p>图片后</p>`,true);
  await expect(editor.locator('.editor-asset img')).toHaveCount(1);await expect(editor.locator('annotation')).toHaveText(norm);await expect(editor).toContainText('图片前');await expect(editor).toContainText('图片后');
  expect(await editor.evaluate(el=>Array.from(el.children).map(el=>el.tagName))).toEqual(['P','FIGURE','P']);
  await page.keyboard.press('Control+s');await page.getByRole('button',{name:'返回导图',exact:true}).click();await page.reload();await expect(page.locator('.node-card .asset-image')).toHaveCount(1);
});
test('嵌入图片可本地保存，公式图片的 TeX alt 转成可编辑公式',async({page})=>{
  const editor=await open(page);const src=await page.evaluate(async()=>{const blob=await (await fetch('/demo/triangle.png')).blob();return await new Promise<string>(resolve=>{const r=new FileReader();r.onload=()=>resolve(String(r.result));r.readAsDataURL(blob);});});
  await paste(page,`<p>文字</p><img src="${src}" alt="图片"><p><img src="unavailable.png" alt="$${norm}$"></p>`);
  await expect(editor.locator('.editor-asset img')).toHaveCount(1);await expect(editor.locator('annotation')).toHaveText(norm);
});
test('长块公式在窄卡片内自动适配，编辑和阅读均无横向溢出',async({page})=>{
  const editor=await open(page);await editor.evaluate((el,latex)=>(el as any).editor.commands.setContent({type:'doc',content:[{type:'mathBlock',attrs:{latex}}]}),error+String.raw`+\frac{1}{2}+\frac{3}{4}+\frac{5}{6}`);
  await page.getByRole('button',{name:'返回导图',exact:true}).click();
  const card=page.locator('.node-card').filter({has:page.getByText('勾股定理',{exact:true})});
  await card.getByRole('button',{name:'编辑卡片正文'}).click();
  const block=page.locator('[contenteditable=true] .math-block');
  await expect.poll(()=>block.evaluate(el=>el.scrollWidth<=el.clientWidth+2)).toBe(true);
  await page.getByRole('button',{name:'完成编辑',exact:true}).click();
  await expect.poll(()=>card.locator('.math-block').evaluate(el=>el.scrollWidth<=el.clientWidth+2)).toBe(true);
});
test('无法导入的网页图片保留地址和前后文字',async({page})=>{
  const editor=await open(page);await paste(page,'<p>前文</p><img src="https://example.com/image.png" alt="参考图"><p>后文</p>');
  await expect(editor).toContainText('https://example.com/image.png');await expect(editor).toContainText('前文');await expect(editor).toContainText('后文');
});
