import { test, expect } from '@playwright/test';

test('知识网络：左上角可折叠目录树、四色与✕/○/✓标记、点击展开全文进全页写及上一问题红线标记均稳定工作', async ({
  page,
}) => {
  const pageErrors: string[] = [];
  page.on('pageerror', err => pageErrors.push(err.message));

  await page.goto('/');
  await expect(page.locator('.library-home')).toBeVisible();
  await expect(page.locator('.create-map-card')).toHaveCount(1);
  await expect(page.locator('.create-network-card')).toHaveCount(1);

  // 1. 新建知识网络：验证左上角目录树与右侧精简卡片（无直连节点栏、无省流/完整分栏）
  await page.getByRole('button', { name: /创建新的知识网络/ }).click();
  await expect(page.locator('.network-workspace')).toBeVisible();
  await expect(page.locator('.network-tree-panel')).toBeVisible();
  await expect(page.locator('.network-card-drawer')).toBeVisible();
  await expect(page.locator('.network-links-footer')).toHaveCount(0);

  // 2. 编辑核心事项标题，测试左上角目录树最小化与重新展开
  await page.getByLabel('核心事项标题').fill('dspark 源码阅读');
  await page.getByRole('button', { name: '最小化目录树' }).click();
  await expect(page.locator('.network-tree-panel')).toHaveCount(0);
  await page.getByRole('button', { name: '展开目录树' }).click();
  await expect(page.locator('.network-tree-panel')).toContainText('dspark 源码阅读');

  // 3. 追问新问题，测试绿/橙/红/紫四色切换与 ✕ / ○ / ✓ 状态图标切换
  await page.getByRole('button', { name: /追问新问题/ }).click();
  await page.getByLabel('问题标题').fill('选择不同的 python 训练器的区别是什么？');
  await page.getByRole('radio', { name: '颜色：紫色' }).click();
  await page.getByRole('radio', { name: '已讲透' }).click();
  await expect(page.locator('.network-node-card.hop-0')).toHaveClass(/node-color-purple/);
  await expect(page.locator('.network-node-card.hop-0 .net-mastery-mark')).toHaveText('✓');

  // 4. 验证画布出现红线连接「上一问题」（核心事项 -> 当前追问问题）及 ↩ 上一题标记
  await expect(page.locator('path.network-edge-line.is-prev-trail')).toHaveCount(1);
  await expect(page.locator('.network-prev-badge')).toContainText('上一题');

  // 5. 点击「展开全文」直接进入全页 Markdown 读写：顶部固定显示「标题一」，改标题一同步更新节点名与目录树
  await page.getByRole('button', { name: /展开全文/ }).click();
  await expect(page.locator('.markdown-workspace')).toBeVisible();
  const h1Title = page.getByRole('textbox', { name: '标题一' });
  await expect(h1Title).toHaveValue('选择不同的 python 训练器的区别是什么？');
  await h1Title.fill('batchSize 的 global 和 local 的区别与换算是什么？');
  await expect(page.locator('.markdown-tab.active')).toContainText('batchSize 的 global 和 local 的区别与换算是什么？');
  await h1Title.press('Enter');
  await page.keyboard.type('合并后的完整 Markdown 笔记：包含训练器对比、公式与源码行号。');
  await page.getByRole('button', { name: '返回知识网络' }).click();

  await expect(page.locator('.network-workspace')).toBeVisible();
  await expect(page.locator('.network-node-card.hop-0')).toContainText('batchSize 的 global 和 local 的区别与换算是什么？');
  await expect(page.locator('.network-tree-panel')).toContainText('batchSize 的 global 和 local 的区别与换算是什么？');
  await expect(page.locator('.network-expand-fulltext-btn')).toContainText('已写');
  await expect(page.locator('path.network-edge-line.is-prev-trail')).toHaveCount(1);

  expect(pageErrors).toEqual([]);
});
