import {test,expect} from '@playwright/test';

test.beforeEach(async({page})=>{await page.goto('/');await page.getByRole('button',{name:'模型架构'}).click();await page.getByRole('tab',{name:'视图',exact:true}).click();await page.getByRole('button',{name:'编辑',exact:true}).click();await expect(page.locator('.arch-node')).toHaveCount(8);await expect(page.locator('.arch-status')).toContainText('已保存');});

test('首页进入、编辑加法端口与配置，保存后重新打开，预览退出回到首页',async({page})=>{
  const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
  await page.locator('.arch-operator').first().click();await expect(page.getByLabel('组件名称')).toHaveValue('残差加法 1');
  await page.getByLabel('组件名称').fill('我的残差加法');await page.getByLabel('算子符号').fill('Σ');
  await page.getByRole('button',{name:'添加端口',exact:true}).first().click();await expect(page.getByLabel('输入端口 3 名称')).toBeVisible();
  await page.getByLabel('输入端口 3 名称').fill('第三路');await expect(page.locator('.arch-status')).toContainText('已保存');
  await page.getByRole('button',{name:'预览',exact:true}).click();await expect(page.locator('.arch-inspector')).toHaveCount(0);await expect(page.locator('.arch-node')).toHaveCount(8);
  await page.getByRole('button',{name:'编辑',exact:true}).click();await page.getByRole('button',{name:'返回思维导图首页'}).click();await expect(page.getByRole('button',{name:'创建新的思维导图'})).toBeVisible();
  await page.reload();await page.getByRole('button',{name:'模型架构'}).click();await page.getByRole('tab',{name:'视图',exact:true}).click();await page.getByRole('button',{name:'编辑',exact:true}).click();await page.locator('.arch-operator').first().click();await expect(page.getByLabel('组件名称')).toHaveValue('我的残差加法');await expect(page.getByLabel('输入端口 3 名称')).toHaveValue('第三路');
  expect(errors).toEqual([]);await page.screenshot({path:'output/architecture-parts/editor-live.png',fullPage:true});
});

test('添加、复制、撤销、删除节点与端口连接清理',async({page})=>{
  await page.locator('.arch-palette-item').filter({hasText:'Linear'}).click();await expect(page.locator('.arch-node')).toHaveCount(9);
  await page.getByLabel('组件名称').fill('投影层');await page.getByLabel('配置 输入维度').fill('2048');
  await page.getByRole('button',{name:'复制选中组件'}).click();await expect(page.locator('.arch-node')).toHaveCount(10);
  await page.getByRole('button',{name:'撤销架构编辑'}).click();await expect(page.locator('.arch-node')).toHaveCount(9);
  await page.getByRole('button',{name:'重做架构编辑'}).click();await expect(page.locator('.arch-node')).toHaveCount(10);
  await page.locator('.arch-operator').first().click();await page.getByRole('button',{name:'删除端口 b',exact:true}).click();await expect(page.locator('.react-flow__edge')).toHaveCount(8);
  await page.getByRole('button',{name:'撤销架构编辑'}).click();await expect(page.locator('.react-flow__edge')).toHaveCount(9);
});

test('空白图拖放与手动连线，编辑残差线与拐点，JSON 导出再导入',async({page})=>{
  await page.getByLabel('新建架构模板').selectOption('blank');await page.getByRole('button',{name:'新建架构',exact:true}).click();await expect(page.locator('.arch-node')).toHaveCount(0);
  const pane=await page.locator('.arch-canvas').boundingBox();
  for(const [kind,x,y] of [['linear',150,100],['add',350,350]] as const){
    const data=await page.evaluateHandle(k=>{const dt=new DataTransfer();dt.setData('application/qingtu-architecture',k);return dt;},kind);
    await page.locator('.arch-canvas').dispatchEvent('drop',{dataTransfer:data,clientX:pane!.x+x,clientY:pane!.y+y});
  }
  await expect(page.locator('.arch-node')).toHaveCount(2);await page.getByLabel('新连线语义').selectOption('residual');
  const source=page.locator('.arch-node').filter({hasText:'Linear'}).locator('.source'),target=page.locator('.arch-operator .target[data-handleid="b"]');
  await source.dragTo(target);await expect(page.locator('.react-flow__edge')).toHaveCount(1);
  await expect(page.getByLabel('连线语义',{exact:true})).toHaveValue('residual');await page.getByLabel('连线标签').fill('手动残差');await page.getByLabel('折线横坐标').fill('550');
  await expect(page.getByRole('button',{name:'拖动连线拐点'})).toBeVisible();
  const bend=await page.getByRole('button',{name:'拖动连线拐点'}).boundingBox();await page.mouse.move(bend!.x+6,bend!.y+6);await page.mouse.down();await page.mouse.move(bend!.x+35,bend!.y+6,{steps:5});await page.mouse.up();await expect(page.getByLabel('折线横坐标')).not.toHaveValue('550');
  const download=page.waitForEvent('download');await page.getByRole('button',{name:'导出 JSON'}).click();const downloaded=await download;const path=await downloaded.path();expect(path).toBeTruthy();
  await page.locator('input[type=file]').setInputFiles(path!);await expect(page.locator('.arch-node')).toHaveCount(2);await expect(page.locator('.react-flow__edge')).toHaveCount(1);await expect(page.getByLabel('切换模型架构').locator('option')).toHaveCount(3);
});

test('损坏文件导入失败时保留图，架构快捷键不修改思维导图',async({page})=>{
  await page.locator('input[type=file]').setInputFiles({name:'bad.json',mimeType:'application/json',buffer:Buffer.from('{"title":"坏数据"}')});await expect(page.getByRole('alert')).toContainText('当前架构已保留');await expect(page.locator('.arch-node')).toHaveCount(8);
  await page.getByRole('button',{name:'关闭架构错误提示'}).click();await page.locator('.arch-operator').first().click();await page.keyboard.press('Control+d');await expect(page.locator('.arch-node')).toHaveCount(9);await page.keyboard.press('Control+z');await expect(page.locator('.arch-node')).toHaveCount(8);
});

test('首次完整适应画布，自定义配置与拖动位置可保存和撤销',async({page})=>{
  const pane=await page.locator('.arch-canvas').boundingBox();
  await expect.poll(async()=>{const first=await page.locator('.arch-node').first().boundingBox(),last=await page.locator('.arch-node').last().boundingBox();return !!first&&!!last&&first.y>=pane!.y&&last.y+last.height<=pane!.y+pane!.height;}).toBe(true);
  const readPosition=()=>page.evaluate(()=>{const l=JSON.parse(localStorage.getItem('qingtu-architectures-v1')!);return l.documents.find((d:{id:string})=>d.id===l.activeId).nodes[0].position;});
  const before=await readPosition(),first=page.locator('.arch-node').first();await first.click();await page.getByLabel('新配置项名称').fill('自定义宽度');await page.getByRole('button',{name:'添加配置项'}).click();await page.getByLabel('配置 自定义宽度').fill('8192');
  const box=await first.boundingBox();await page.mouse.move(box!.x+box!.width/2,box!.y+20);await page.mouse.down();await page.mouse.move(box!.x+box!.width/2-80,box!.y+40,{steps:8});await page.mouse.up();
  await expect.poll(readPosition).not.toEqual(before);await page.getByRole('button',{name:'撤销架构编辑'}).click();await expect.poll(readPosition).toEqual(before);
  await page.setViewportSize({width:900,height:700});await expect(page.locator('.arch-inspector')).toBeVisible();expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});
