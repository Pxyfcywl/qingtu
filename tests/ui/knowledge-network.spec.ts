import { test, expect } from '@playwright/test';

test('知识网络：蜂窝探照灯 1/2 层清晰与 3/4/5+ 层渐隐、单击点亮、双击居中、拖动聚焦中心、全图连线及展开全文标题一同步均稳定工作', async ({
  page,
}) => {
  const pageErrors: string[] = [];
  page.on('pageerror', err => pageErrors.push(err.message));

  await page.goto('/');
  await expect(page.locator('.library-home')).toBeVisible();
  await expect(page.locator('.create-map-card')).toHaveCount(1);
  await expect(page.locator('.create-network-card')).toHaveCount(1);

  // 1. 新建知识网络并编辑核心事项标题（验证顶栏不显示冗余的「Markdown 编辑 / 网络演示」）
  await page.getByRole('button', { name: /创建新的知识网络/ }).click();
  await expect(page.locator('.network-workspace')).toBeVisible();
  await expect(page.locator('header.topbar').getByRole('button', { name: /Markdown 编辑/ })).toHaveCount(0);
  await expect(page.locator('header.topbar').getByRole('button', { name: /网络演示/ })).toHaveCount(0);
  await expect(page.locator('.network-tree-panel')).toBeVisible();
  await page.getByLabel('核心事项标题').fill('dspark 源码阅读');

  // 2. 连续延展 5 层追问节点（Q1 -> Q2 -> Q3 -> Q4 -> Q5）
  for (let i = 1; i <= 5; i++) {
    await page.getByRole('button', { name: /追问新问题/ }).click();
    await page.getByLabel('问题标题').fill(`第${i}层追问问题`);
  }

  // 测试四色与 ✕/○/✓ 标记，以及「上一节点」仅连线变红（不出现「上一路径」遮挡气泡、不把上一节点改成红边框）
  await page.getByRole('radio', { name: '颜色：紫色' }).click();
  await page.getByRole('radio', { name: '已讲透' }).click();
  await expect(page.locator('.network-node-card.hop-0')).toHaveClass(/node-color-purple/);
  await expect(page.locator('.network-node-card.hop-0 .net-mastery-mark')).toHaveText('✓');
  await expect(page.locator('path.network-edge-line.is-prev-trail')).toHaveCount(1);
  await expect(page.locator('.network-edge-pill')).toHaveCount(0);
  await expect(page.locator('.network-prev-badge,.network-node-card.is-prev-node')).toHaveCount(0);
  await expect(
    page.locator('.network-node-card').filter({ hasText: '第4层追问问题' })
  ).toHaveClass(/node-color-green/);

  // 3. 通过左上角目录树跳回「dspark 源码阅读」起点，验证 0/1/2 清晰、3/4 渐隐、5 不可见
  await page.locator('.network-tree-panel').getByRole('button', { name: 'dspark 源码阅读' }).click();
  const cardByTitle = (t: string) =>
    page.locator('.network-node-card').filter({ hasText: t });

  await expect(cardByTitle('dspark 源码阅读')).toHaveAttribute('data-net-tier', 'center');
  await expect(cardByTitle('第1层追问问题')).toHaveAttribute('data-net-tier', 'clear');
  await expect(cardByTitle('第2层追问问题')).toHaveAttribute('data-net-tier', 'clear');
  await expect(cardByTitle('第3层追问问题')).toHaveAttribute('data-net-tier', 'fade3');
  await expect(cardByTitle('第4层追问问题')).toHaveAttribute('data-net-tier', 'fade4');
  await expect(cardByTitle('第5层追问问题')).toHaveAttribute('data-net-tier', 'hidden');

  // 4. 单击第 3 层变浅节点：该节点立刻点亮为不变浅（pinned），保留「点亮」角标，且中心节点仅显示简洁打勾图标（无「当前聚焦 / 直连 X 项 · 迷雾隐藏 Y」冗余文字）！
  await cardByTitle('第3层追问问题').click();
  await expect(cardByTitle('第3层追问问题')).toHaveAttribute('data-net-tier', 'pinned');
  await expect(cardByTitle('第3层追问问题').locator('.network-pin-pill')).toContainText('点亮');
  await expect(cardByTitle('dspark 源码阅读')).toHaveAttribute('data-net-tier', 'center');
  await expect(cardByTitle('dspark 源码阅读').locator('.network-center-focus-pill')).toBeVisible();
  await expect(cardByTitle('dspark 源码阅读')).not.toContainText('当前聚焦');
  await expect(cardByTitle('dspark 源码阅读')).not.toContainText('核心聚焦');
  await expect(cardByTitle('dspark 源码阅读')).not.toContainText('直连');
  await expect(cardByTitle('dspark 源码阅读')).not.toContainText('迷雾隐藏');

  // 5. 双击第 1 层节点：平滑将其移至视野正中心成为新的聚焦中心
  const q1Box = await cardByTitle('第1层追问问题').boundingBox();
  expect(q1Box).not.toBeNull();
  await page.mouse.dblclick(q1Box!.x + q1Box!.width / 2, q1Box!.y + q1Box!.height / 2);
  await expect(cardByTitle('第1层追问问题')).toHaveAttribute('data-net-tier', 'center');
  // 原本不可见的第 5 层节点现在变为 4 跳微弱可见
  await expect(cardByTitle('第5层追问问题')).toHaveAttribute('data-net-tier', 'fade4');

  // 6. 点击「连线」按钮：无顶部横幅、不显示「已连·点此断开 / 点击连接」文字，改用金色亮星与暗淡星标直观区分！
  await page.locator('.network-top-right-hud').getByRole('button', { name: '连线', exact: true }).click();
  await expect(page.locator('.network-link-banner')).toHaveCount(0);
  await expect(cardByTitle('第5层追问问题')).toHaveAttribute('data-net-tier', 'link');
  await expect(cardByTitle('dspark 源码阅读').locator('[data-link-star="lit"]')).toHaveCount(1);
  await expect(cardByTitle('第5层追问问题').locator('[data-link-star="dim"]')).toHaveCount(1);
  await expect(page.locator('.network-node-card')).not.toContainText(['点此断开']);
  await expect(page.locator('.network-node-card')).not.toContainText(['点击连接']);
  // 即使第 5 层在屏幕较远处，也可在连线模式下自由拖动画布找到它并点击连线
  const q5BeforePan = await cardByTitle('第5层追问问题').boundingBox();
  if (q5BeforePan && (q5BeforePan.y < 80 || q5BeforePan.x < 310)) {
    const sb = (await page.locator('.network-stage-touch').boundingBox())!;
    const cx = sb.x + sb.width / 2;
    const cy = sb.y + sb.height / 2;
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    await page.mouse.move(cx + 220, cy + 260, { steps: 6 });
    await page.mouse.up();
  }
  await cardByTitle('第5层追问问题').click();
  await page.locator('.network-top-right-hud').getByRole('button', { name: '完成连线', exact: true }).click();
  // 退出连线模式后，第 5 层节点已与当前中心「第1层追问问题」直连，升级为 1 跳清晰不变浅！
  await expect(cardByTitle('第5层追问问题')).toHaveAttribute('data-net-tier', 'clear');

  // 7. 鼠标拖动画布视野，将「dspark 源码阅读」拖入屏幕正中间时自动将其切换为新的中心聚焦节点
  const rootCard = cardByTitle('dspark 源码阅读');
  const rootBox = await rootCard.boundingBox();
  expect(rootBox).not.toBeNull();
  const stageBox = (await page.locator('.network-stage-touch').boundingBox())!;
  const sx = stageBox.x + stageBox.width / 2;
  const sy = stageBox.y + stageBox.height / 2;
  const dragDx = sx - (rootBox!.x + rootBox!.width / 2);
  const dragDy = sy - (rootBox!.y + rootBox!.height / 2);
  await page.mouse.move(sx, sy);
  await page.mouse.down();
  await page.mouse.move(sx + dragDx, sy + dragDy, { steps: 10 });
  await page.mouse.up();
  await expect(cardByTitle('dspark 源码阅读')).toHaveAttribute('data-net-tier', 'center');

  // 8. 点击右侧卡片「展开全文」进入全页编辑，修改顶部「标题一」同步节点名称
  await page.getByRole('button', { name: /展开全文/ }).click();
  await expect(page.locator('.markdown-workspace')).toBeVisible();
  const h1Title = page.getByRole('textbox', { name: '标题一' });
  await expect(h1Title).toHaveValue('dspark 源码阅读');
  await h1Title.fill('dspark 源码与微调全链路复盘');
  await h1Title.press('Enter');
  await page.keyboard.type('探照灯蜂窝网络下的核心笔记正文。');
  await page.getByRole('button', { name: '返回知识网络' }).click();

  await expect(page.locator('.network-workspace')).toBeVisible();
  await expect(page.locator('.network-node-card.hop-0')).toContainText('dspark 源码与微调全链路复盘');
  await expect(page.locator('.network-expand-fulltext-btn')).toContainText('已写');

  expect(pageErrors).toEqual([]);
});
