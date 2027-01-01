import {test,expect,type Page} from './legacy-fixture';
import type {MindDocument} from '../../src/domain/types';

const nav=(page:Page)=>page.getByRole('navigation',{name:'项目目录'});
const detail=(page:Page)=>page.getByRole('region',{name:'所选节点'});
const item=(page:Page,name:string)=>nav(page).getByRole('button',{name,exact:true});
const more=(page:Page)=>page.getByLabel('更多 Markdown 操作',{exact:true});

async function openDirectory(page:Page) {
  await page.goto('/');
  await page.evaluate(async()=>{
    const {editDocument}=await import('/src/state.ts' as string);
    const {makeNode}=await import('/src/domain/tree.ts' as string);
    editDocument((doc:MindDocument)=>{
      const parent=Object.values(doc.nodes).find(node=>node.title==='三角函数')!;
      const folder=Object.values(doc.nodes).find(node=>node.title==='基础概念')!;
      const child=makeNode(parent,'card','三角函数笔记');
      child.extraParentIds=[folder.id];
      child.body={type:'doc',content:[
        {type:'heading',attrs:{level:1},content:[{type:'text',text:'开头'}]},
        ...Array.from({length:80},(_,index)=>({type:'paragraph',content:[{type:'text',text:'正文段落 '+index}]})),
        {type:'heading',attrs:{level:2},content:[{type:'text',text:'末尾结论'}]},
      ]};
      doc.nodes[child.id]=child;
      parent.childIds.push(child.id);
      parent.childrenCollapsed=true;
    });
  });
  await page.getByRole('button',{name:'目录树',exact:true}).click();
  await expect(nav(page)).toBeVisible();
}

test('目录按主父子层级呈现，分类可展开，Markdown 父项可独立阅读',async({page})=>{
  await openDirectory(page);
  await expect(page.getByRole('button',{name:'目录树',exact:true})).toHaveAttribute('aria-pressed','true');
  await expect(page.locator('.react-flow')).toHaveCount(0);
  await item(page,'基础概念').click();
  await expect(item(page,'基础概念')).toHaveAttribute('aria-current','page');
  await expect(item(page,'随文字自动调整大小的普通节点')).toBeVisible();
  await expect(item(page,'三角函数笔记')).toHaveCount(0);
  await item(page,'三角函数').click();
  await expect(detail(page)).toContainText('研究角与边的关系');
  await expect(item(page,'三角函数笔记')).toHaveCount(0);
  await item(page,'展开 三角函数').click();
  await expect(detail(page)).toContainText('研究角与边的关系');
  await item(page,'三角函数笔记').click();
  await expect(detail(page).locator('.directory-path,.directory-detail-heading,.directory-markdown-tools')).toHaveCount(0);
  await expect(detail(page).locator('.markdown-reading')).toContainText('正文段落 0');
  await expect(detail(page).locator('[contenteditable=true]')).toHaveCount(0);
  await more(page).click();
  await page.getByRole('button',{name:'显示本文大纲'}).click();
  await detail(page).locator('.markdown-outline').getByRole('button',{name:'末尾结论'}).click();
  await expect(detail(page).locator('.markdown-reading h2')).toBeInViewport();
  await expect(nav(page).getByRole('button',{name:'三角函数笔记',exact:true})).toBeInViewport();
  await item(page,'勾股定理').click();
  await expect(detail(page).locator('.markdown-reading .katex')).toBeVisible();
  await expect(detail(page).locator('.markdown-reading .asset-image')).toBeVisible();
  await page.getByRole('button',{name:'思维导图',exact:true}).click();
  await expect(page.locator('.react-flow')).toBeVisible();
  await expect(page.locator('.mind-node.is-selected')).toContainText('勾股定理');
});

test('目录中切换保护无效草稿，保存后可在两种视图查看同一份正文',async({page})=>{
  await openDirectory(page);
  await item(page,'勾股定理').click();
  await more(page).click();
  await page.getByRole('button',{name:'源码',exact:true}).click();
  const source=page.getByRole('textbox',{name:'Markdown 源码'});
  await source.fill(':::columns 3:2\n:::column\n未完成');
  await expect(page.locator('.markdown-source-error')).toBeVisible();
  await item(page,'三角函数').click();
  await expect(source).toHaveValue(/未完成/);
  await expect(item(page,'勾股定理')).toHaveAttribute('aria-current','page');
  await page.getByRole('button',{name:'思维导图',exact:true}).click();
  await expect(source).toBeVisible();
  await source.fill('## 两种视图共用正文\n\n保存的内容');
  await item(page,'三角函数').click();
  await expect(detail(page)).toContainText('研究角与边的关系');
  await item(page,'勾股定理').click();
  await expect(detail(page).locator('.markdown-reading h2')).toHaveText('两种视图共用正文');
  await page.getByRole('button',{name:'思维导图',exact:true}).click();
  await expect(page.locator('.node-card').filter({hasText:'勾股定理'})).toContainText('保存的内容');
  await page.keyboard.press('Control+s');
  await expect(page.locator('.save-indicator')).toContainText('已保存');
  await page.reload();
  await page.getByRole('button',{name:'目录树',exact:true}).click();
  await item(page,'勾股定理').click();
  await expect(detail(page).locator('.markdown-reading')).toContainText('保存的内容');
});

test('主工具栏切换阅读，目录栏可拖动、收起并恢复上次宽度',async({page})=>{
  await openDirectory(page);
  await item(page,'勾股定理').click();
  const toolbar=page.locator('.topbar');
  const editor=detail(page).locator('[contenteditable=true]');
  const reader=detail(page).locator('.markdown-reading');
  const splitter=page.getByRole('separator',{name:'调整目录树宽度'});
  await expect(toolbar.getByRole('button',{name:'阅读',exact:true})).toHaveAttribute('aria-pressed','true');
  await toolbar.getByRole('button',{name:'即时编辑',exact:true}).click();
  await expect(editor).toBeVisible();
  await toolbar.getByRole('button',{name:'阅读',exact:true}).click();
  await expect(reader).toBeVisible();
  for(const width of [1440,900]){
    await page.setViewportSize({width,height:800});
    const bounds=await page.evaluate(()=>{
      const rect=(selector:string)=>document.querySelector(selector)!.getBoundingClientRect();
      return {
        modesRight:rect('.directory-markdown-toolbar').right,
        projectLeft:rect('.document-view-switch').left,
        lastControlRight:rect('.topbar > button:last-child').right,
        viewWidth:innerWidth,
        contentGap:rect('.markdown-reading').top-rect('.topbar').bottom,
      };
    });
    expect(bounds.modesRight).toBeLessThanOrEqual(bounds.projectLeft);
    expect(bounds.lastControlRight).toBeLessThanOrEqual(bounds.viewWidth);
    expect(Math.abs(bounds.contentGap)).toBeLessThan(1);
  }
  const initialWidth=Number(await splitter.getAttribute('aria-valuenow'));
  const divider=(await splitter.boundingBox())!;
  await page.mouse.move(divider.x+divider.width/2,divider.y+divider.height/2);
  await page.mouse.down();
  await page.mouse.move(divider.x+divider.width/2+74,divider.y+divider.height/2,{steps:6});
  await page.mouse.up();
  await expect(splitter).toHaveAttribute('aria-valuenow',String(initialWidth+74));
  const widthAfterDrag=(await nav(page).boundingBox())!.width;
  expect(widthAfterDrag).toBe(initialWidth+74);
  await nav(page).getByRole('button',{name:'隐藏目录树'}).click();
  await expect(item(page,'勾股定理')).toBeHidden();
  await expect(splitter).toHaveCount(0);
  await expect(reader).toBeVisible();
  expect((await nav(page).boundingBox())!.width).toBeLessThan(60);
  await page.reload();
  await toolbar.getByRole('button',{name:'目录树',exact:true}).click();
  await nav(page).getByRole('button',{name:'显示目录树'}).click();
  await expect(splitter).toHaveAttribute('aria-valuenow',String(widthAfterDrag));
  await expect(item(page,'勾股定理')).toBeVisible();
  await splitter.press('End');
  await expect(splitter).toHaveAttribute('aria-valuenow',(await splitter.getAttribute('aria-valuemax'))!);
  await splitter.press('Home');
  await expect(splitter).toHaveAttribute('aria-valuenow',(await splitter.getAttribute('aria-valuemin'))!);
});

