import {test,expect,type Page} from './legacy-fixture';
test('双击图片全窗口预览，鼠标位置缩放和左键四向拖动不影响画布',async({page})=>{
 await page.goto('/');await expect(page.locator('.startup')).toHaveCount(0);await expect(page.locator('.node-image .asset-image')).toBeVisible();const canvas=page.locator('.react-flow__viewport');await expect.poll(()=>canvas.getAttribute('style')).not.toBe('transform: translate(0px, 0px) scale(1);');await page.waitForTimeout(500);
 await page.locator('.node-image .asset-image').dblclick();const viewer=page.getByRole('dialog',{name:'图片预览'}),image=viewer.locator('img'),stage=viewer.locator('.image-viewer-stage');await expect(viewer).toBeVisible();
 const transform=await canvas.getAttribute('style');const screen=page.viewportSize()!,frame=await viewer.boundingBox();expect(frame!.width).toBe(screen.width);expect(frame!.height).toBe(screen.height);
 await expect.poll(()=>image.evaluate((el:HTMLImageElement)=>el.naturalWidth)).toBeGreaterThan(0);await expect.poll(async()=>(await image.boundingBox())!.width).toBeGreaterThan(200);const before=(await image.boundingBox())!,x=before.x+before.width*.6,y=before.y+before.height*.6;await page.mouse.move(x,y);await page.mouse.wheel(0,-200);await expect.poll(async()=>(await image.boundingBox())!.width).toBeGreaterThan(before.width);
 const zoomed=(await image.boundingBox())!;expect((x-zoomed.x)/zoomed.width).toBeCloseTo(.6,2);expect((y-zoomed.y)/zoomed.height).toBeCloseTo(.6,2);
 await page.mouse.move(screen.width/2,screen.height/2);await page.mouse.down();await page.mouse.move(screen.width/2+100,screen.height/2-70,{steps:6});await page.mouse.up();
 await expect.poll(async()=>(await image.boundingBox())!.x).toBeCloseTo(zoomed.x+100,0);const moved=(await image.boundingBox())!;expect(moved.y).toBeCloseTo(zoomed.y-70,0);await expect(viewer).toBeVisible();
 await page.mouse.move(screen.width/2,screen.height/2);await page.mouse.down();await page.mouse.move(screen.width/2-70,screen.height/2+90,{steps:6});await page.mouse.up();await expect.poll(async()=>(await image.boundingBox())!.x).toBeCloseTo(moved.x-70,0);
 await page.mouse.wheel(0,200);await expect.poll(async()=>(await image.boundingBox())!.width).toBeLessThan(zoomed.width);await page.getByLabel('适应窗口',{exact:true}).click();await expect.poll(async()=>(await image.boundingBox())!.width).toBeCloseTo(before.width,0);await expect(stage).toHaveCSS('overflow','hidden');
 await page.keyboard.press('Escape');await expect(viewer).toHaveCount(0);expect(await canvas.getAttribute('style')).toBe(transform);
});
test('编辑中单击选中图片，双击预览，关闭后保留图片选择',async({page})=>{
 await page.goto('/');await page.locator('.node-card').filter({has:page.getByText('勾股定理',{exact:true})}).getByLabel('编辑卡片正文').click();const area=page.locator('[contenteditable=true]');await expect(area.locator('img')).toBeVisible();await area.locator('img').click();await expect(page.getByRole('dialog',{name:'图片预览'})).toHaveCount(0);await expect(area.locator('.editor-asset')).toHaveClass(/ProseMirror-selectednode/);await area.locator('img').dblclick();await expect(page.getByRole('dialog',{name:'图片预览'})).toBeVisible();await page.getByLabel('关闭图片预览').click();await expect(area).toBeVisible();await expect(page.getByLabel('正文格式工具栏')).toBeVisible();await expect(area.locator('.editor-asset')).toHaveClass(/ProseMirror-selectednode/);await page.keyboard.press('Delete');await expect(area.locator('img')).toHaveCount(0);
});

const paragraph=(text='')=>({type:'paragraph',...(text?{content:[{type:'text',text}]}:{})});
const image=(alt='测试图片')=>({type:'assetImage',attrs:{assetId:'builtin:triangle',alt}});
async function editImage(page:Page,fullPage=false,content:unknown[]=[paragraph('图片前'),image(),paragraph('图片后')]){
 await page.goto('/');const card=page.locator('.node-card').filter({has:page.getByText('勾股定理',{exact:true})});
 await card.getByLabel(fullPage?'全页编辑卡片':'编辑卡片正文',{exact:true}).click();const editor=page.locator('[contenteditable=true]');await expect(editor).toBeVisible();
 await editor.evaluate((el,content)=>(el as any).editor.commands.setContent({type:'doc',content}),content);return editor;
}

test('阅读卡片单击图片直接定位，Delete 只删除图片，保存重开仍保留卡片',async({page})=>{
 await page.goto('/');const card=page.locator('.node-card').filter({has:page.getByText('勾股定理',{exact:true})});
 await card.locator('.asset-image').click();const editor=page.locator('[contenteditable=true]');await expect(editor.locator('.editor-asset.ProseMirror-selectednode')).toHaveCount(1);
 await expect(page.getByRole('dialog',{name:'图片预览'})).toHaveCount(0);await page.keyboard.press('Delete');await expect(editor.locator('img')).toHaveCount(0);await expect(card).toBeVisible();await expect(editor).toContainText('适用于直角三角形');
 await editor.press('Escape');await page.keyboard.press('Control+s');await expect(page.locator('.save-indicator')).toContainText('已保存');await page.reload();await expect(card).toBeVisible();await expect(card.locator('.asset-image')).toHaveCount(0);await expect(card).toContainText('适用于直角三角形');
});

for(const fullPage of [false,true]){
 const mode=fullPage?'全页':'卡片';
 for(const key of ['Delete','Backspace'])test(`${mode}选中图片按 ${key} 只删除图片`,async({page})=>{
  const editor=await editImage(page,fullPage);await editor.locator('img').click();await expect(page.getByRole('dialog',{name:'图片预览'})).toHaveCount(0);await page.keyboard.press(key);await expect(editor.locator('img')).toHaveCount(0);await expect(editor).toHaveText('图片前图片后');
 });
 test(`${mode}选中图片右移回车可在下面写字，左移可在上面写字`,async({page})=>{
  const editor=await editImage(page,fullPage);await editor.locator('img').click();await page.keyboard.press('ArrowRight');await page.keyboard.press('Enter');await page.keyboard.insertText('图下注释');
  await expect(editor.locator('p')).toHaveText(['图片前','','图下注释图片后']);await expect(editor.locator('img')).toHaveCount(1);
  await editor.locator('img').click();await page.keyboard.press('ArrowLeft');await page.keyboard.insertText('图前补充');await expect(editor.locator('p').first()).toHaveText('图片前图前补充');
 });
 test(`${mode}选中正文末尾图片可直接回车继续写字`,async({page})=>{
  const editor=await editImage(page,fullPage,[paragraph('图片前'),image()]);await editor.locator('img').click();await page.keyboard.press('Enter');await page.keyboard.insertText('末尾注释');await expect(editor.locator('figure + p').first()).toHaveText('末尾注释');await expect(editor.locator('img')).toHaveCount(1);
 });
}

test('双栏尾图右移回车仍在原栏，连续图片删除精确定位',async({page})=>{
 const editor=await editImage(page,true,[{type:'columns',attrs:{ratio:'1:1'},content:[{type:'column',content:[paragraph('左栏'),image('左图')]},{type:'column',content:[paragraph('右栏')]}]},paragraph('栏后')]);
 await editor.getByAltText('左图').click();await page.keyboard.press('ArrowRight');await page.keyboard.press('Enter');await page.keyboard.insertText('左图下面');await expect(editor.locator('.rich-column').first()).toContainText('左图下面');await expect(editor.locator('.rich-column').last()).toHaveText('右栏');
 await editor.evaluate(el=>(el as any).editor.commands.setContent({type:'doc',content:[{type:'assetImage',attrs:{assetId:'builtin:triangle',alt:'第一张'}},{type:'assetImage',attrs:{assetId:'builtin:triangle',alt:'第二张'}},{type:'paragraph',content:[{type:'text',text:'保留后文'}]}]}));
 await editor.getByAltText('第二张').click();await page.keyboard.press('Delete');await expect(editor.getByAltText('第一张')).toHaveCount(1);await expect(editor.getByAltText('第二张')).toHaveCount(0);await expect(editor).toContainText('保留后文');
});

test('表格单元格尾图左右移动和换行保留在当前单元格',async({page})=>{
 const editor=await editImage(page,true,[{type:'table',content:[{type:'tableRow',content:[{type:'tableCell',content:[image()]},{type:'tableCell',content:[paragraph('相邻单元格')]}]}]}]);
 await editor.locator('img').click();await page.keyboard.press('ArrowLeft');await page.keyboard.insertText('图上');await expect(editor.locator('td').first().locator('p').first()).toHaveText('图上');
 await editor.locator('img').click();await page.keyboard.press('ArrowRight');await page.keyboard.press('Enter');await page.keyboard.insertText('图下');await expect(editor.locator('td').first()).toContainText('图下');await expect(editor.locator('td').last()).toHaveText('相邻单元格');await expect(editor.locator('img')).toHaveCount(1);
});

test('阅读中的重复图片按顺序定位，选择第二张删除时保留第一张',async({page})=>{
 const editor=await editImage(page,false,[paragraph('前文'),image('第一张'),image('第二张'),paragraph('后文')]);await editor.press('Escape');
 const card=page.locator('.node-card').filter({has:page.getByText('勾股定理',{exact:true})});await card.getByAltText('第二张').click();await expect(editor.locator('.editor-asset.ProseMirror-selectednode img')).toHaveAttribute('alt','第二张');await page.keyboard.press('Backspace');await expect(editor.getByAltText('第一张')).toHaveCount(1);await expect(editor.getByAltText('第二张')).toHaveCount(0);await expect(editor).toContainText('前文');await expect(editor).toContainText('后文');
});


test('末尾图片右移不改正文，回车后能继续输入',async({page})=>{
 const editor=await editImage(page,true,[paragraph('前文'),image()]);await editor.locator('img').click();
 const before=await editor.evaluate(el=>(el as any).editor.getJSON());await page.keyboard.press('ArrowRight');expect(await editor.evaluate(el=>(el as any).editor.getJSON())).toEqual(before);
 await page.keyboard.press('Enter');await page.keyboard.insertText('图下正文');await expect(editor.locator('p').last()).toHaveText('图下正文');await expect(editor.locator('p').first()).toHaveText('前文');await expect(editor.locator('img')).toHaveCount(1);
});

test('独立图片节点单击只选中，双击才放大',async({page})=>{
 await page.goto('/');const image=page.locator('.node-image .asset-image');await image.click();await expect(page.getByRole('dialog',{name:'图片预览'})).toHaveCount(0);await expect(page.locator('.node-image')).toHaveClass(/is-selected/);await image.dblclick();await expect(page.getByRole('dialog',{name:'图片预览'})).toBeVisible();
});

test('编辑器已加载后从阅读状态双击图片仍可预览',async({page})=>{
 const editor=await editImage(page);await editor.press('Escape');await page.locator('.node-card .asset-image').dblclick({delay:120});await expect(page.getByRole('dialog',{name:'图片预览'})).toBeVisible();
});


test('首次从阅读卡片双击图片，编辑器加载期间也能放大',async({page})=>{
 await page.goto('/');await page.locator('.node-card .asset-image').dblclick();await expect(page.getByRole('dialog',{name:'图片预览'})).toBeVisible();await page.getByLabel('关闭图片预览').click();await expect(page.locator('[contenteditable=true] .editor-asset.ProseMirror-selectednode')).toHaveCount(1);
});
