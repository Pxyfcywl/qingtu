import {test,expect,type Page} from '@playwright/test';

async function openRope(page:Page){
  await page.getByRole('button',{name:'展开目录 GQA Attention',exact:true}).click();
  await page.getByRole('button',{name:'展开目录 Q · RoPE',exact:true}).click();
}
async function details(page:Page){await page.getByRole('button',{name:'打开计算页 ↗',exact:true}).click();await expect(page.getByLabel('张量计算页',{exact:true})).toBeVisible();}
async function selectLeaf(page:Page,title:string){await page.getByRole('button',{name:`定位 ${title}`,exact:true}).click();}
test.beforeEach(async({page})=>{await page.goto('/');await page.getByRole('button',{name:/^模型架构/}).click();await expect(page.locator('.architecture-explorer')).toBeVisible();});

test('主图精简、嵌套追踪，顶部计算页返回保留展开和画布位置',async({page})=>{
  const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
  await expect(page.locator('.tensor-root-node')).toHaveCount(8);await expect(page.locator('.tensor-inspector,.arch-topbar,.arch-document-bar')).toHaveCount(0);
  const pane=await page.locator('.tensor-stage .react-flow').boundingBox();expect(pane!.width).toBeGreaterThan(1200);expect(pane!.height).toBeGreaterThan(800);
  await expect.poll(async()=>{const nodes=await page.locator('.tensor-root-node').all(),first=await nodes[0].boundingBox(),last=await nodes.at(-1)!.boundingBox();return !!first&&!!last&&first.y>=pane!.y&&last.y+last.height<=pane!.y+pane!.height;}).toBe(true);
  await page.screenshot({path:'output/tensor-flow/overview-wide.png'});
  await openRope(page);await selectLeaf(page,'余弦 C');await expect(page.locator('.tensor-edge-active')).not.toHaveCount(0);
  await expect(page.locator('[data-tensor-node$="/Qrope/cos"]')).toBeInViewport();await page.waitForTimeout(300);
  const transform=await page.locator('.tensor-stage .react-flow__viewport').getAttribute('style');
  await details(page);await expect(page.getByRole('button',{name:'切换计算页 余弦 C',exact:true})).toBeVisible();await expect(page.locator('.tensor-stage')).toBeHidden();
  await page.getByRole('button',{name:'查看元素 C[1,1]',exact:true}).click();await expect(page.getByTestId('element-formula')).toHaveAttribute('data-formula',/500000/);
  await page.getByRole('button',{name:'← 返回架构图',exact:true}).click();
  await expect(page.locator('[data-tensor-node$="/Qrope"]')).toHaveAttribute('data-expanded','true');expect(await page.locator('.tensor-stage .react-flow__viewport').getAttribute('style')).toBe(transform);
  await page.getByRole('button',{name:'收起目录 Q · RoPE',exact:true}).click();await expect(page.locator('.tensor-graph-breadcrumb')).toContainText('余弦 C');
  await page.getByRole('button',{name:'收起目录 GQA Attention',exact:true}).click();await expect(page.locator('.tensor-root-node')).toHaveCount(8);
  await page.getByRole('button',{name:'切换计算页 余弦 C',exact:true}).click();await expect(page.locator('.tensor-inspector h2')).toHaveText('余弦 C');
  await page.getByRole('button',{name:'关闭计算页 余弦 C',exact:true}).click();await expect(page.locator('.tensor-stage')).toBeVisible();
  expect(errors).toEqual([]);
});

test('计算页参数实验同步分式与切片，一对通道不显示越界列',async({page})=>{
  await openRope(page);await selectLeaf(page,'余弦 C');await details(page);
  await page.getByRole('button',{name:'参数与实验',exact:true}).click();await page.getByRole('button',{name:'开始参数实验',exact:true}).click();
  await page.getByRole('button',{name:'切换到小尺寸示例',exact:true}).click();await page.getByRole('button',{name:'查看元素 C[1,1]',exact:true}).click();
  await expect(page.getByTestId('element-formula')).toHaveAttribute('data-formula',/1 \/ 10000\^/);
  await page.getByLabel('浏览参数 theta').fill('100');await expect(page.getByTestId('element-formula')).toHaveAttribute('data-formula',/1 \/ 100\^/);
  await page.getByLabel('浏览参数 rotary').fill('2');await expect(page.getByRole('table',{name:'C 矩阵切片'}).locator('thead th')).toHaveCount(2);
  await expect(page.getByTestId('element-formula')).toHaveAttribute('data-formula',/2 × 0 \/ 2/);
  await page.getByLabel('浏览参数 rotary').fill('3');await expect(page.locator('.tensor-parameter-error')).toContainText('偶数');
  await page.getByLabel('浏览参数 rotary').fill('4');await expect(page.locator('.tensor-parameter-error')).toHaveCount(0);
  await page.getByRole('button',{name:'模型配置',exact:true}).click();await expect(page.getByLabel('浏览参数 theta')).toHaveValue('500000');
});

test('四个矩阵的旋转推导与四维固定轴联动，浏览不改保存内容',async({page})=>{
  const before=await page.evaluate(()=>localStorage.getItem('qingtu-architectures-v1'));
  await openRope(page);await page.getByRole('button',{name:'展开目录 广播、配对与旋转',exact:true}).click();await selectLeaf(page,'第一个旋转分量 u′');await details(page);
  await page.getByLabel('固定轴 b').fill('1');await page.getByLabel('固定轴 h').fill('2');
  const derivation=page.getByRole('region',{name:'RoPE 矩阵运算展开'});
  await expect(derivation.getByTestId('matrix-operands').locator('.tensor-equation-matrix')).toHaveCount(4);
  await expect(derivation.getByTestId('matrix-products').locator('.tensor-equation-matrix')).toHaveCount(2);
  await expect(derivation.getByTestId('matrix-result').locator('.tensor-equation-matrix')).toHaveCount(1);
  await expect(derivation.getByTestId('matrix-operands').locator('.tensor-equation-matrix').nth(1).locator('.tensor-math').last()).toHaveAttribute('data-latex',/\\cos/);
  await expect(derivation.getByTestId('matrix-result').locator('.tensor-math').last()).toHaveAttribute('data-latex',/\\cos.*-.*\\sin/);
  await expect(derivation).toContainText('逐元素相乘');await expect(derivation.locator('.tensor-equation-fixed')).toContainText('2');
  await page.getByRole('button',{name:'查看元素 u′[1,2,0,0]',exact:true}).click();await expect(page.getByTestId('element-formula')).toHaveAttribute('data-formula',/u\[1, 2, 0, 0\].*−.*v\[1, 2, 0, 0\]/);
  await page.screenshot({path:'output/tensor-flow/rope-four-matrices.png'});
  await page.getByLabel('切片行轴').selectOption('0');await expect(derivation).toContainText('沿 batch / head 广播');
  expect(await page.evaluate(()=>localStorage.getItem('qingtu-architectures-v1'))).toBe(before);
  await page.setViewportSize({width:1000,height:760});await expect(page.locator('.tensor-inspector')).toBeVisible();expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await page.getByRole('button',{name:'查看矩阵 C 的来源',exact:true}).click();await expect(page.locator('.tensor-inspector h2')).toHaveText('余弦 C');await expect(page.getByRole('button',{name:'切换计算页 第一个旋转分量 u′',exact:true})).toBeVisible();
});

test('卡片形状使用 KaTeX，分头计算页说明 B/T 来源及转置',async({page})=>{
  await page.getByRole('button',{name:'展开目录 GQA Attention',exact:true}).click();await page.getByRole('button',{name:'展开目录 Q / K / V 投影与分头',exact:true}).click();
  const q=page.locator('[data-tensor-node$="/Qheads"]');await expect(q.locator('.tensor-card-bindings')).toContainText('沿用输入');await expect(q.locator('.tensor-card-bindings .tensor-math').last()).toHaveAttribute('data-latex','Q_{\\mathrm{proj}}');await expect(q.locator('.tensor-shape .katex')).toHaveCount(1);
  await page.locator('.tensor-outline-row').filter({hasText:'分头与轴交换'}).first().locator('button').last().click();await details(page);
  const origin=page.getByRole('region',{name:'维度含义与来源'});await expect(origin).toContainText('输入第 0 轴');await expect(origin).toContainText('token');await expect(origin).toContainText('始终在第');await expect(origin).toContainText('只改变位置');
  await page.screenshot({path:'output/tensor-flow/dimension-origin-wide.png'});
});

test('矩阵行内分式渲染和轴颜色对应，视图设置不占额外横栏',async({page})=>{
  await page.getByRole('tab',{name:'视图',exact:true}).click();await expect(page.getByLabel('当前模型')).toHaveText('minimind-v1');await expect(page.getByLabel('切换模型架构')).toHaveCount(0);await expect(page.getByRole('button',{name:'编辑',exact:true})).toBeVisible();
  await page.getByRole('tab',{name:'结构',exact:true}).click();await openRope(page);await selectLeaf(page,'角度 Φ');await details(page);
  const table=page.getByRole('table',{name:'Φ 矩阵切片'}),cell=page.getByRole('button',{name:'查看元素 Φ[1,0]',exact:true});
  await expect(table).toHaveClass(/tensor-matrix-expressions/);await expect(cell.locator('.katex')).toHaveCount(1);
  const expression=await cell.locator('.tensor-math').getAttribute('data-latex');expect(expression).toContain('500000');expect(expression).toContain('\\frac{1}{');expect(expression).not.toContain('^{-');expect(expression).not.toContain('=');
  await expect(page.getByTestId('element-formula').locator('.tensor-math')).toHaveAttribute('data-latex',/=/);
  const controls=await page.locator('.tensor-axis-selectors').boundingBox(),content=await page.locator('.tensor-detail-content').boundingBox();expect(Math.abs(controls!.x+controls!.width/2-content!.x-content!.width/2)).toBeLessThan(2);
  await cell.click();for(const axis of ['t','j']){
    const color=await page.locator(`.tensor-axis-color-key [data-axis-color="${axis}"]`).evaluate(e=>getComputedStyle(e).color);
    expect(await cell.locator('.katex-html [style*="color"]').evaluateAll(list=>list.map(e=>getComputedStyle(e).color))).toContain(color);
  }
  await expect(page.locator('.architecture-explorer .katex-error,.architecture-explorer .katex-display')).toHaveCount(0);await page.screenshot({path:'output/tensor-flow/colored-inline-formulas-wide.png'});
  await page.getByRole('button',{name:'矩阵显示符号',exact:true}).click();await expect(table).not.toHaveClass(/tensor-matrix-expressions/);
  await page.getByRole('button',{name:'矩阵显示计算式',exact:true}).click();await expect(table).toHaveClass(/tensor-matrix-expressions/);
});

test('RoPE 原子变量解释和连线可追踪，阅读尺度的卡片与矩阵公式完整清晰',async({page})=>{
  await openRope(page);await selectLeaf(page,'通道对索引 j');
  const j=page.locator('[data-tensor-node$="/Qrope/pairIndex"]');
  await expect(j).toHaveAttribute('class',/tensor-trace-selected/);
  await expect(j.locator('.tensor-card-note')).toContainText('不是行索引');
  for(const key of ['rotary','pairCount'])await expect(page.locator(`[data-tensor-node$="/Qrope/${key}"]`)).toHaveClass(/tensor-trace-upstream/);
  for(const key of ['omega','angles','cos','sin'])await expect(page.locator(`[data-tensor-node$="/Qrope/${key}"]`)).toHaveClass(/tensor-trace-downstream/);
  await selectLeaf(page,'频率 ω');await page.waitForTimeout(250);
  const omega=page.locator('[data-tensor-node$="/Qrope/omega"]');
  const size=await omega.evaluate(e=>{const node=e.getBoundingClientRect(),formula=e.querySelector('.tensor-card-formula .tensor-math')!.getBoundingClientRect(),note=e.querySelector('.tensor-card-note')!.getBoundingClientRect(),tags=e.querySelector('.tensor-output-tags')!.getBoundingClientRect();return {formulaHeight:formula.height,inside:formula.right<=node.right-5&&formula.bottom<note.top&&tags.bottom<node.bottom,blank:tags.top-note.bottom};});
  expect(size.formulaHeight).toBeGreaterThan(30);expect(size.inside).toBe(true);expect(size.blank).toBeLessThan(40);
  await details(page);await expect(page.locator('.tensor-variable-explanation')).toContainText('角频率');
  await expect(page.locator('.tensor-detail-relationships')).toContainText('θ');
  await page.getByRole('button',{name:'← 返回架构图',exact:true}).click();await selectLeaf(page,'余弦 C');await details(page);
  const cell=page.getByRole('button',{name:'查看元素 C[0,1]',exact:true});
  const math=await cell.locator('.tensor-math').boundingBox(),box=await cell.boundingBox();
  expect(math!.height).toBeGreaterThan(40);expect(math!.width).toBeGreaterThan(200);
  expect(math!.x).toBeGreaterThan(box!.x);expect(math!.x+math!.width).toBeLessThan(box!.x+box!.width);expect(math!.y+math!.height).toBeLessThan(box!.y+box!.height);
  await expect(page.locator('.architecture-explorer .katex-error,.architecture-explorer .katex-display')).toHaveCount(0);
});

test('残差相加默认保持简洁，按需展开示例后通道与矩阵联动',async({page})=>{
  const before=await page.evaluate(()=>localStorage.getItem('qingtu-architectures-v1'));
  await selectLeaf(page,'残差加法 2');await details(page);
  await expect(page.locator('.tensor-addition-simple')).toBeVisible();await expect(page.locator('.residual-addition')).toBeHidden();
  await page.getByText('展开两路向量示例',{exact:true}).click();
  const process=page.getByRole('region',{name:'残差相加过程',exact:true});
  await expect(process).toBeVisible();await expect(process.locator('.residual-vector')).toHaveCount(3);
  await expect(process.locator('[data-residual-vector="main"]')).toContainText('FFN 分支');
  await expect(process.locator('[data-residual-vector="residual"]')).toContainText('残差加法 1');
  await expect(process.locator('.tensor-matrix')).toHaveCount(0);
  await process.getByRole('button',{name:'相加输出 通道 3',exact:true}).click();
  for(const branch of ['main','residual','output'])await expect(process.locator(`[data-residual-vector="${branch}"] [data-channel="3"]`)).toHaveAttribute('aria-pressed','true');
  await page.getByLabel('相加序列 b',{exact:true}).fill('1');await page.getByLabel('相加词位置 t',{exact:true}).fill('2');await page.getByLabel('相加通道 i',{exact:true}).fill('4095');
  await expect(page.getByTestId('residual-selected-rule')).toHaveAttribute('data-indices','1,2,4095');
  await expect(process.locator('.residual-exact-equation .tensor-math')).toHaveAttribute('data-latex',/Y_.*4095.*Y_.*ffn.*4095.*H_.*residual.*4095/);
  await expect(process.locator('.residual-window')).toContainText('4092–4095');
  await page.screenshot({path:'output/tensor-flow/residual-process-selected.png'});
  await process.getByText('完整矩阵切片',{exact:true}).click();
  await expect(page.getByRole('button',{name:'查看元素 Y_residual[1,2,4095]',exact:true})).toHaveAttribute('aria-pressed','true');
  await page.getByRole('button',{name:'查看元素 Y_residual[1,2,4092]',exact:true}).click();
  await expect(page.getByTestId('residual-selected-rule')).toHaveAttribute('data-indices','1,2,4092');
  await process.getByRole('button',{name:'查看FFN 分支来源',exact:true}).click();await expect(page.locator('.tensor-inspector h2')).toHaveText('下投影');
  await page.getByRole('button',{name:'切换计算页 残差加法 2',exact:true}).click();await expect(page.getByTestId('residual-selected-rule')).toHaveAttribute('data-indices','1,2,4092');
  expect(await page.evaluate(()=>localStorage.getItem('qingtu-architectures-v1'))).toBe(before);
});

test('相加过程随实验维度夹紧选择，Attention 分支来源准确且窄屏无页面溢出',async({page})=>{
  await selectLeaf(page,'残差加法 1');await details(page);
  await page.getByText('展开两路向量示例',{exact:true}).click();
  await expect(page.locator('[data-residual-vector="main"]')).toContainText('Attention 分支');
  await page.getByLabel('相加通道 i',{exact:true}).fill('4095');
  await page.getByRole('button',{name:'参数与实验',exact:true}).click();await page.getByRole('button',{name:'开始参数实验',exact:true}).click();
  await page.getByRole('button',{name:'切换到小尺寸示例',exact:true}).click();
  await expect(page.getByTestId('residual-selected-rule')).toHaveAttribute('data-indices','0,1,15');
  await page.getByLabel('浏览参数 B').fill('1');await page.getByLabel('浏览参数 T').fill('1');await page.getByLabel('浏览参数 D').fill('3');
  await expect(page.getByTestId('residual-selected-rule')).toHaveAttribute('data-indices','0,0,2');
  for(const branch of ['main','residual','output'])await expect(page.locator(`[data-residual-vector="${branch}"] .residual-channels>button`)).toHaveCount(3);
  await page.setViewportSize({width:900,height:760});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  const overflow=await page.locator('.residual-channels>button').evaluateAll(buttons=>buttons.some(e=>{const b=e.getBoundingClientRect(),m=e.querySelector('.tensor-math')!.getBoundingClientRect();return m.right>b.right||m.left<b.left;}));expect(overflow).toBe(false);
  await expect(page.locator('.architecture-explorer .katex-error')).toHaveCount(0);
});

test('分头公式直接呈现轴变化，点击公式可查看形状和索引对应',async({page})=>{
  await page.getByRole('button',{name:'展开目录 GQA Attention',exact:true}).click();await page.getByRole('button',{name:'展开目录 Q / K / V 投影与分头',exact:true}).click();
  await page.locator('.tensor-outline-row').filter({hasText:'分头与轴交换'}).first().locator('button').last().click();
  const node=page.locator('[data-tensor-node$="/Qheads"]');await expect(node.locator('.tensor-kind')).toHaveText('轴变换');
  const formulas=await node.locator('.tensor-card-formula .tensor-math').evaluateAll(es=>es.map(e=>e.getAttribute('data-latex')));expect(formulas.join(' ')).not.toMatch(/reshape|transpose/);expect(formulas).toHaveLength(3);
  await node.getByRole('button',{name:'查看公式说明 分头与轴交换',exact:true}).click();await expect(page.locator('.tensor-stage')).toBeVisible();await expect(node).toHaveClass(/tensor-trace-selected/);
  await node.getByRole('button',{name:'查看公式说明 分头与轴交换',exact:true}).dblclick();
  const explanation=page.getByRole('region',{name:'操作含义与维度变化',exact:true});await expect(explanation).toContainText('拆分通道轴');await expect(explanation).toContainText('交换词与头轴');await expect(explanation).toContainText('数值保持不变');
  await expect(explanation.locator('.tensor-operation-steps .tensor-math').nth(1)).toHaveAttribute('data-latex',/4096.*32.*128/);
  await page.screenshot({path:'output/tensor-flow/math-operation-heads.png'});
});

test('连续前向从空缓存到逐词解码，形状与状态交接同步且不改保存内容',async({page})=>{
  const before=await page.evaluate(()=>localStorage.getItem('qingtu-architectures-v1'));
  await page.getByRole('tab',{name:'推理',exact:true}).click();await page.getByRole('button',{name:'从空缓存开始',exact:true}).click();
  await expect(page.locator('.tensor-forward-phase')).toHaveText('预填充');await expect(page.getByLabel('缓存步状态')).toContainText('0');
  await page.getByRole('button',{name:'定位缓存交接',exact:true}).click();
  const next=page.locator('[data-tensor-node$="/Knext"]');await expect(next.locator('.tensor-kind')).toHaveText('状态交接');
  await expect(next.locator('.tensor-shape')).toHaveAttribute('aria-label','张量形状 [2, 8, 3, 128]');
  await page.getByRole('button',{name:'查看下一步（输入 1 词）',exact:true}).click();await expect(page.locator('.tensor-forward-phase')).toHaveText('逐词解码');
  await expect(next.locator('.tensor-shape')).toHaveAttribute('aria-label','张量形状 [2, 8, 4, 128]');
  await page.getByRole('button',{name:'查看下一步（输入 1 词）',exact:true}).click();await expect(next.locator('.tensor-shape')).toHaveAttribute('aria-label','张量形状 [2, 8, 5, 128]');
  await page.getByRole('button',{name:'布局',exact:true}).click();await expect(page.locator('[data-tensor-node$="/@next"]')).toHaveClass(/tensor-trace-selected/);
  await page.getByRole('button',{name:'恢复本次配置',exact:true}).click();await expect(next.locator('.tensor-shape')).toHaveAttribute('aria-label','张量形状 [2, 8, 5, 128]');
  await expect(page.locator('.tensor-forward-phase')).toHaveText('带缓存的分段前向');await expect(page.getByLabel('缓存步状态')).toContainText('当前运行时示例');
  expect(await page.evaluate(()=>localStorage.getItem('qingtu-architectures-v1'))).toBe(before);
});

test('首次历史缓存为空，词数公式高亮输入长度，权重可追踪',async({page})=>{
  await page.getByRole('tab',{name:'推理',exact:true}).click();await page.getByRole('button',{name:'从空缓存开始',exact:true}).click();
  await page.getByRole('tab',{name:'结构',exact:true}).click();await page.getByRole('button',{name:'展开目录 GQA Attention',exact:true}).click();
  await page.getByRole('button',{name:'展开目录 本步历史缓存',exact:true}).click();await selectLeaf(page,'历史 K 缓存');await details(page);
  await expect(page.getByLabel('空缓存',{exact:true})).toBeVisible();await expect(page.getByRole('table')).toHaveCount(0);
  await page.getByRole('button',{name:'← 返回架构图',exact:true}).click();await page.getByRole('button',{name:'展开目录 Q · RoPE',exact:true}).click();await selectLeaf(page,'当前词数 T');
  const read=page.locator('[data-tensor-node$="/Qrope/tokenCount"]');await expect(read.locator('.tensor-card-formula .tensor-math').first()).toHaveAttribute('data-latex',/underbrace.*boxed/);await expect(read.locator('.tensor-card-note')).not.toContainText('编号');
  await page.getByRole('button',{name:'展开目录 SwiGLU FFN',exact:true}).click();await selectLeaf(page,'门控投影');
  await expect(page.locator('[data-tensor-node$="/gateWeight"]')).toHaveClass(/tensor-trace-upstream/);
  await expect(page.locator('.architecture-explorer .katex-error')).toHaveCount(0);
});

test('RoPE 输入明确为同一上游引用，小字变量用 KaTeX，新增轴有具体含义',async({page})=>{
  await openRope(page);await selectLeaf(page,'输入 Z（分头后的 Q/K）');
  const z=page.locator('[data-tensor-node$="/Qrope/z"]');await expect(z.locator('.tensor-kind')).toHaveText('输入引用');
  await z.getByRole('button',{name:'查看公式说明 输入 Z（分头后的 Q/K）',exact:true}).dblclick();
  const explanation=page.getByRole('region',{name:'操作含义与维度变化',exact:true});await expect(explanation).toContainText('没有重新计算');await expect(page.getByRole('table')).toHaveCount(0);
  await page.getByRole('button',{name:/^查看同一张量的上游来源/}).click();await expect(page.locator('.tensor-inspector h2')).toHaveText('分头与轴交换');
  await page.getByRole('button',{name:'← 返回架构图',exact:true}).click();
  const note=page.locator('[data-tensor-node$="/Qrope/pairIndex"] .tensor-card-note');await expect(note.locator('.tensor-math')).toHaveCount(2);expect(await note.innerText()).not.toContain('$');
  await page.getByRole('button',{name:'展开目录 广播、配对与旋转',exact:true}).click();await selectLeaf(page,'合并两路分量 · 新增末轴');
  const stack=page.locator('[data-tensor-node$="/Qrope/stack"]');await expect(stack.locator('.tensor-kind')).toHaveText('新增轴');await stack.getByRole('button',{name:'查看公式说明 合并两路分量 · 新增末轴',exact:true}).dblclick();
  await expect(page.getByRole('region',{name:'操作含义与维度变化',exact:true})).toContainText('对内分量轴');await expect(page.locator('.tensor-operation-steps .tensor-math').first()).toHaveAttribute('data-latex',/64.*2/);
  await expect(page.locator('.architecture-explorer .katex-error')).toHaveCount(0);
});
