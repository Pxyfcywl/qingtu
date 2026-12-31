import { test, expect } from '@playwright/test';

test('首页新建知识网络，编辑省流版与完整版 Markdown、追问扩展 3 层及全页编辑均零报错稳定工作', async ({
  page,
}) => {
  const pageErrors: string[] = [];
  page.on('pageerror', err => pageErrors.push(err.message));

  await page.goto('/');
  await expect(page.locator('.library-home')).toBeVisible();
  await expect(page.locator('.create-map-card')).toHaveCount(1);
  await expect(page.locator('.create-network-card')).toHaveCount(1);

  // 1. 点击「创建新的知识网络」进入同心双环工作区
  await page.getByRole('button', { name: /创建新的知识网络/ }).click();
  await expect(page.locator('.network-workspace')).toBeVisible();
  await expect(page.locator('.network-card-drawer')).toBeVisible();

  // 2. 编辑核心事项标题
  const titleInput = page.getByLabel('核心事项标题');
  await titleInput.fill('训练并评测 dspark 投机解码模型');

  // 3. 点击右侧省流版占位区进入 BodyEditor（此前未传 inlineTools 会触发 useViewport 崩溃空白）
  await page.locator('.network-card-placeholder').click();
  await expect(page.locator('.network-card-scroll .body-editor')).toBeVisible();
  await expect(page.locator('.network-card-scroll .markdown-format-tools')).toBeVisible();

  const editor = page.locator('.network-card-scroll .tiptap');
  await editor.click();
  await page.keyboard.type('省流版500字核心概述：使用 BF16 微调草稿头并由 Target 一次并行 Verify。');
  await expect(page.locator('.network-word-budget')).toContainText('/ 1000 词');

  // 点击完成按钮退回浏览态，确认内容正常渲染
  await page.locator('.network-word-budget').getByRole('button', { name: /完成/ }).click();
  await expect(page.locator('.network-card-browse .rich-doc')).toContainText(
    '省流版500字核心概述'
  );

  // 4. 切换到「完整版」，点击「编辑」按钮输入详细 Markdown 并使用工具栏粗体按钮
  await page.getByRole('tab', { name: /完整版/ }).click();
  await page.locator('.network-word-budget').getByRole('button', { name: /编辑/ }).click();
  await expect(page.locator('.network-card-scroll .tiptap')).toBeVisible();
  await page.locator('.network-card-scroll .tiptap').click();
  await page.getByRole('button', { name: '粗体', exact: true }).click();
  await page.keyboard.type('完整版1000字详细实验记录与 Case Show');
  await page.keyboard.press('Escape');
  await expect(page.locator('.network-card-browse .rich-doc')).toContainText(
    '完整版1000字详细实验记录'
  );

  // 5. 连续向外追问 3 层问题，验证同心双环最多只展示 2 层并折叠更深层
  await page.getByRole('button', { name: /追问新问题/ }).click();
  await page.getByLabel('问题标题').fill('第1层问题：BF16 与 FP8 对 Verify 有什么影响？');
  await page.getByRole('button', { name: /追问新问题/ }).click();
  await page.getByLabel('问题标题').fill('第2层问题：Reject 后为什么从残差分布重采样？');
  await page.getByRole('button', { name: /追问新问题/ }).click();
  await page.getByLabel('问题标题').fill('第3层问题：KV Cache 回滚指针怎么写？');

  // 回到核心事项：应只看到核心事项(0层) + 第1层 + 第2层（共3个卡片），第3层被折叠为 +1
  await page.getByRole('button', { name: '核心事项', exact: true }).click();
  await expect(page.locator('.network-node-card')).toHaveCount(3);
  await expect(page.locator('.network-hidden-hop-badge')).toContainText('+1');

  // 6. 打开「全页编辑」并成功返回知识网络
  await page.locator('.network-card-top-actions').getByRole('button', { name: /全页编辑/ }).click();
  await expect(page.locator('.markdown-workspace')).toBeVisible();
  await page.getByRole('button', { name: '返回知识网络' }).click();
  await expect(page.locator('.network-workspace')).toBeVisible();

  expect(pageErrors).toEqual([]);
});
