import {test,expect} from './legacy-fixture';

const paragraphs=Array.from({length:300},(_,i)=>`第 ${i+1} 段：${'长正文'.repeat(180)}`);
const source=paragraphs.join('\n\n');

for(const format of ['plain','html'] as const){
 test(`长正文 ${format} 粘贴、提交、保存和重载完整保留`,async({page})=>{
  await page.goto('/');
  const card=()=>page.locator('.node-card').filter({has:page.getByText('勾股定理',{exact:true})});
  await card().getByRole('button',{name:'全页编辑卡片',exact:true}).click();
  const editor=page.locator('.markdown-workspace [contenteditable=true]');await expect(editor).toBeVisible();
  await editor.evaluate(el=>(el as any).editor.commands.setContent({type:'doc',content:[{type:'paragraph'}]}));
  await editor.evaluate((el,{paragraphs,source,format})=>{
   const data=new DataTransfer();data.setData('text/plain',source);
   if(format==='html')data.setData('text/html',paragraphs.map(text=>`<p>${text}</p>`).join(''));
   el.dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}));
  },{paragraphs,source,format});
  await expect(editor.locator('p')).toHaveCount(300);
  expect(await editor.locator('p').allTextContents()).toEqual(paragraphs);
  await page.keyboard.press('Control+s');await expect(page.locator('.save-indicator')).toContainText('已保存');
  await expect(page.getByRole('alert')).toHaveCount(0);
  await page.getByRole('button',{name:'返回导图',exact:true}).click();await page.reload();
  await card().getByRole('button',{name:'全页编辑卡片',exact:true}).click();
  await expect(editor.locator('p')).toHaveCount(300);
  expect(await editor.locator('p').allTextContents()).toEqual(paragraphs);
  await page.getByRole('button',{name:'源码',exact:true}).click();
  await expect(page.getByRole('textbox',{name:'Markdown 源码'})).toHaveValue(source);
  await expect(page.getByRole('alert')).toHaveCount(0);
 });
}

test('超过 150000 字符的 Markdown 源码可以保存并重载',async({page})=>{
 await page.goto('/');
 const card=()=>page.locator('.node-card').filter({has:page.getByText('勾股定理',{exact:true})});
 await card().getByRole('button',{name:'全页编辑卡片',exact:true}).click();
 await page.getByRole('button',{name:'源码',exact:true}).click();
 await page.getByRole('textbox',{name:'Markdown 源码'}).fill(source);
 await expect(page.locator('.markdown-source-error')).toHaveCount(0);
 await page.getByRole('button',{name:'即时编辑',exact:true}).click();
 const editor=page.locator('.markdown-workspace [contenteditable=true]');await expect(editor.locator('p')).toHaveCount(300);
 expect(await editor.locator('p').allTextContents()).toEqual(paragraphs);
 await page.keyboard.press('Control+s');await expect(page.locator('.save-indicator')).toContainText('已保存');
 await page.getByRole('button',{name:'返回导图',exact:true}).click();await page.reload();
 await card().getByRole('button',{name:'全页编辑卡片',exact:true}).click();
 await page.getByRole('button',{name:'源码',exact:true}).click();
 await expect(page.getByRole('textbox',{name:'Markdown 源码'})).toHaveValue(source);
 await expect(page.getByRole('alert')).toHaveCount(0);
});
