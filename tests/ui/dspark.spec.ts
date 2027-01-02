import { test, expect } from '@playwright/test';

test('DSpark 核心架构画布：清爽顶层张量图、多级原地展开、5层循环与5层串联母线切换、模块聚焦面包屑及源码详情均稳定工作', async ({
  page,
}) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));

  await page.goto('/');
  await expect(page.locator('.library-home')).toBeVisible();
  await expect(page.locator('.create-dspark-card')).toHaveCount(1);

  // 1. 进入 DSpark 核心画布：全屏无侧栏挤压，推理架构顶层清爽模块卡全部可见
  await page.getByRole('button', { name: /DSpark 架构图/ }).click();
  await expect(page.locator('.dspark-workspace')).toBeVisible();
  await expect(page.locator('.document-tab.dspark-tab')).toBeVisible();
  await expect(page.locator('[data-dspark-node="inf/backbone"]')).toBeVisible();

  // 2. 原地展开 5× Qwen3DSparkDecoderLayer，继续多级展开内部 Qwen3DSparkAttention，切换 L2 与「5层串联母线」对比视图
  await page
    .locator('[data-dspark-node="inf/backbone"]')
    .getByRole('button', { name: /展开 5× Qwen3DSparkDecoderLayer/ })
    .click();
  await expect(page.locator('[data-dspark-node="inf/backbone/attn"]')).toBeVisible();
  await expect(page.locator('[data-dspark-node="inf/backbone/draft_crop"]')).toBeVisible();

  await page.getByRole('group', { name: '切换层' }).getByRole('button', { name: 'L2' }).click();
  await expect(page.locator('[data-dspark-node="inf/backbone/h_in"]')).toContainText('h_2');

  // 二级原地展开双源注意力算子
  await page
    .locator('[data-dspark-node="inf/backbone/attn"]')
    .getByRole('button', { name: /展开 Qwen3DSparkAttention/ })
    .click();
  await expect(page.locator('[data-dspark-node="inf/backbone/attn/q_rope"]')).toBeVisible();
  await expect(page.locator('[data-dspark-node="inf/backbone/attn/kv_concat"]')).toBeVisible();

  // 一键切换为「5层串联母线」结构对比视图，验证 Layer 0..4 并排串联呈现
  await page.getByRole('group', { name: '5层结构展示切换' }).getByRole('button', { name: '5层串联母线' }).click();
  await expect(page.locator('[data-dspark-node="inf/backbone/layer_0"]')).toBeVisible();
  await expect(page.locator('[data-dspark-node="inf/backbone/layer_4"]')).toBeVisible();

  // 3. 切换到「训练架构」，展开混合损失模块并聚焦子图，验证面包屑返回与源码详情页
  await page.getByRole('tab', { name: '训练架构' }).click();
  await page
    .locator('[data-dspark-node="trn/loss"]')
    .getByRole('button', { name: /展开 位置衰减混合损失/ })
    .click();
  await expect(page.locator('[data-dspark-node="trn/loss/alpha_sg"]')).toBeVisible();

  await page.getByRole('button', { name: /聚焦 位置衰减混合损失/ }).click();
  await expect(page.locator('.dspark-inline-crumbs')).toContainText('位置衰减混合损失');

  await page.locator('[data-dspark-node="trn/loss/alpha_sg"]').dblclick();
  await expect(page.locator('.dspark-detail-page')).toBeVisible();
  await expect(page.locator('.dspark-detail-page')).toContainText('accept_rate_3d.detach()');

  await page.locator('.detail-back-btn').click();
  await page.locator('.dspark-inline-crumbs').getByRole('button', { name: '全局总览' }).click();
  await expect(page.locator('[data-dspark-node="trn/offline_cache"]')).toBeVisible();

  expect(pageErrors).toEqual([]);
});
