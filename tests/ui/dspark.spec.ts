import { test, expect } from '@playwright/test';

test('DSpark 架构图：首页入口、训练与推理双主图、5层双流主干原地展开、具体 Case 实时参数联动及不遮挡右侧源码数据抽屉均稳定工作', async ({
  page,
}) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));

  await page.goto('/');
  await expect(page.locator('.library-home')).toBeVisible();
  await expect(page.locator('.create-dspark-card')).toHaveCount(1);

  // 1. 从首页第 3 张卡片进入 DSpark 架构图工作台，且顶栏出现持久标签
  await page.getByRole('button', { name: /DSpark 架构图/ }).click();
  await expect(page.locator('.dspark-workspace')).toBeVisible();
  await expect(page.locator('.document-tab.dspark-tab')).toBeVisible();

  // 2. 验证右侧分屏抽屉与主画布同屏并存（彻底修复旧版点击详情隐藏画布的问题）
  await expect(page.locator('.dspark-stage')).toBeVisible();
  await expect(page.locator('.dspark-inspector')).toBeVisible();
  await expect(page.locator('.dspark-inspector')).toContainText('Qwen3DSparkDecoderLayer');

  // 3. 在推理主图原地展开 5 层双流主干，切换检视 Layer 2，验证内部双源 KV 与仅草稿 Q 分支同时可见
  await page
    .locator('[data-dspark-node="inf/backbone"]')
    .getByRole('button', { name: /原地展开/ })
    .click();
  await expect(page.locator('[data-dspark-node="inf/backbone/q_branch"]')).toBeVisible();
  await expect(page.locator('[data-dspark-node="inf/backbone/kv_hybrid"]')).toBeVisible();
  await page.locator('.dspark-layer-switcher').getByRole('button', { name: 'Layer 2' }).click();
  await expect(page.locator('[data-dspark-node="inf/backbone/q_branch"]')).toContainText('Layer 2');

  // 4. 切换具体 Case 剧本与阈值联动：切到 Case 2 GSM8K 验证 τ=8，再切到 Case 3 MT-Bench 验证 thr=0.50 截断至 m=2
  await page.getByRole('button', { name: /Case 2 · GSM8K 算式/ }).click();
  await expect(page.locator('.dspark-token-tape')).toContainText('τ=8');

  await page.getByRole('button', { name: /Case 3 · 开放对话/ }).click();
  await expect(page.locator('.dspark-token-tape')).toContainText('m=2');
  await expect(page.locator('.dspark-token-tape')).toContainText('τ=3');
  // 点选 0.0 不截断预设按钮，送检量实时变为 m=7
  await page.locator('.knob-presets').getByRole('button', { name: '0.0 不截断' }).click();
  await expect(page.locator('.dspark-token-tape')).toContainText('m=7');

  // 5. 点击 VanillaMarkov 节点，右侧抽屉同步切到逐槽位概率修正切面而画布保持可见
  await page.locator('[data-dspark-node="inf/markov_head"]').click();
  await expect(page.locator('.dspark-stage')).toBeVisible();
  await expect(page.locator('[aria-label="VanillaMarkov 词表概率修正切面"]')).toBeVisible();

  // 6. 切换到「训练全链路架构 (Training)」，检视 FlexAttention 二维块掩码热力矩阵与反向梯度截断流
  await page.getByRole('tab', { name: /训练全链路架构/ }).click();
  await page.locator('[data-dspark-node="trn/anchor_mask"]').click();
  await expect(page.locator('.dspark-mask-table')).toBeVisible();
  await page.locator('.dspark-mask-table tbody tr').first().locator('td').nth(4).click();
  await expect(page.locator('.mask-hover-explain')).toContainText('anchor_pos');

  // 切换反向梯度流 ∂L/∂θ，验证冻结节点浮现「⛔ 梯度截断」徽标
  await page.getByRole('button', { name: /反向梯度流/ }).click();
  await expect(page.locator('.dspark-stopgrad-pill').first()).toBeVisible();

  expect(pageErrors).toEqual([]);
});
