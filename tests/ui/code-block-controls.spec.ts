import {test,expect,type Page} from './legacy-fixture';

const plainCode='def answer():\n    return "保留缩进"\n\nanswer()';
const diagramCode='flowchart LR\n    A[提出想法] --> B[绘制图表]';
const markdown='\x60\x60\x60python\n'+plainCode+'\n\x60\x60\x60\n\n\x60\x60\x60mermaid\n'+diagramCode+'\n\x60\x60\x60\n\n后续正文';
const control=(page:Page,name:string)=>page.getByRole('button',{name,exact:true});

async function loadBlocks(page:Page){
  await page.goto('/');
  await control(page,'目录树').click();
  await page.getByRole('navigation',{name:'项目目录'}).getByRole('button',{name:'勾股定理',exact:true}).click();
  await page.getByLabel('更多 Markdown 操作',{exact:true}).click();
  await control(page,'源码').click();
  await page.getByRole('textbox',{name:'Markdown 源码'}).fill(markdown);
  await control(page,'阅读').click();
}

test('目录阅读中普通代码可收起并原样复制，Mermaid 仅在图表按钮打开后显示源码',async({page,context})=>{
  await context.grantPermissions(['clipboard-read','clipboard-write']);
  await loadBlocks(page);
  const reader=page.locator('.markdown-reading');
  const plain=reader.locator('.code-block-frame');
  const diagram=reader.locator('.diagram-block');
  await expect(plain.locator('pre')).toBeVisible();
  await expect(diagram.locator('svg')).toBeVisible();
  await expect(diagram.locator('pre')).toHaveCount(0);
  await plain.getByRole('button',{name:'收起代码'}).click();
  await expect(plain.locator('pre')).toBeHidden();
  await plain.getByRole('button',{name:'复制代码'}).click();
  await expect.poll(()=>page.evaluate(async()=>(await navigator.clipboard.readText()).replace(/\r\n/g,'\n'))).toBe(plainCode);
  await plain.getByRole('button',{name:'展开代码'}).click();
  await expect(plain.locator('pre')).toBeVisible();

  await diagram.locator('svg').click();
  await expect(diagram.locator('pre')).toHaveCount(0);
  const show=diagram.getByRole('button',{name:'显示代码'});
  await expect(show).toHaveAttribute('aria-expanded','false');
  await show.click();
  await expect(diagram.locator('pre')).toHaveText(diagramCode);
  await expect(diagram.locator('svg')).toBeVisible();
  await diagram.getByRole('button',{name:'复制代码'}).click();
  await expect.poll(()=>page.evaluate(async()=>(await navigator.clipboard.readText()).replace(/\r\n/g,'\n'))).toBe(diagramCode);
  await diagram.getByRole('button',{name:'关闭代码'}).click();
  await expect(diagram.locator('pre')).toHaveCount(0);
  await expect(diagram.locator('svg')).toBeVisible();
});

test('即时编辑默认隐藏已存在的 Mermaid 源码，显式展开后可编辑，两类折叠不修改正文',async({page})=>{
  await loadBlocks(page);
  await control(page,'即时编辑').click();
  const editor=page.locator('.markdown-workspace .tiptap');
  const plain=editor.locator('.editor-code-block').filter({has:page.locator('pre[data-language=python]')});
  const diagram=editor.locator('.editor-code-block.has-diagram');
  await expect(diagram.locator('svg')).toBeVisible();
  await expect(diagram.locator('pre')).toBeHidden();
  await plain.getByRole('button',{name:'收起代码'}).click();
  await expect(plain.locator('pre')).toBeHidden();
  await plain.getByRole('button',{name:'展开代码'}).click();
  await expect(plain.locator('pre')).toHaveText(plainCode);
  await diagram.getByRole('button',{name:'显示代码'}).click();
  await expect(diagram.locator('pre')).toBeVisible();
  await page.keyboard.press('End');
  await page.keyboard.insertText(' %% 标注');
  const editedDiagram=diagramCode.replace('flowchart LR','flowchart LR %% 标注');
  await expect(diagram.locator('pre code')).toHaveText(editedDiagram);
  await diagram.getByRole('button',{name:'关闭代码'}).click();
  await expect(diagram.locator('pre')).toBeHidden();
  await expect(diagram.locator('svg')).toBeVisible();
  await control(page,'阅读').click();
  await page.getByLabel('更多 Markdown 操作',{exact:true}).click();
  await control(page,'源码').click();
  const source=await page.getByRole('textbox',{name:'Markdown 源码'}).inputValue();
  expect(source.trim()).toBe(markdown.replace(diagramCode,editedDiagram));
});
