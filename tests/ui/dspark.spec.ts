import { test, expect } from '@playwright/test';

test('DSpark 原版逐变量演化图：无左栏无顶栏全画幅、四级逐变量原地展开、循环切层与5层串联切换、最里层双击不进详情页', async ({
  page,
}) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));

  await page.goto('/');
  await expect(page.locator('.library-home')).toBeVisible();
  await expect(page.locator('.create-dspark-card')).toHaveCount(1);

  // 1. 进入 DSpark 架构图：无左侧栏、无顶部工具栏，原版 EndpointPreview 与模块卡完整呈现
  await page.getByRole('button', { name: /DSpark 架构图/ }).click();
  await expect(page.locator('.dspark-workspace')).toBeVisible();
  await expect(page.locator('.tensor-outline')).toHaveCount(0);
  await expect(page.locator('.tensor-stage-toolbar')).toHaveCount(0);
  await expect(page.locator('[data-tensor-node="inf/draft_tokens"]')).toBeVisible();
  await expect(page.locator('[data-tensor-node="inf/layers"]')).toBeVisible();

  // 2. 四级逐变量展开：5层循环 -> 第 1 层 -> Qwen3DSparkAttention -> qRope 内部 cos/sin/rotate 变量
  await page
    .locator('[data-tensor-node="inf/layers"]')
    .getByRole('button', { name: /展开 第 1–5 层/ })
    .click();
  await expect(page.locator('[data-tensor-node="inf/layers/layer1"]')).toBeVisible();

  // 通过原版 RepeatGuide 下拉切换至第 3 层，并继续展开内部双源注意力与尾部切片 RoPE
  await page.getByLabel('循环查看层').selectOption('3');
  await expect(page.locator('[data-tensor-node="inf/layers/layer3"]')).toBeVisible();

  await page
    .locator('[data-tensor-node="inf/layers/layer3"]')
    .getByRole('button', { name: /展开 第 3 层/ })
    .click();
  await page
    .locator('[data-tensor-node="inf/layers/layer3/attention"]')
    .getByRole('button', { name: /展开 Qwen3DSparkAttention/ })
    .click();
  await expect(page.locator('[data-tensor-node="inf/layers/layer3/attention/kCat"]')).toBeVisible();
  await expect(page.locator('[data-tensor-node="inf/layers/layer3/attention/kNext"]')).toBeVisible();

  await page
    .locator('[data-tensor-node="inf/layers/layer3/attention/qRope"]')
    .getByRole('button', { name: /展开 RoPE/ })
    .click();
  await expect(
    page.locator('[data-tensor-node="inf/layers/layer3/attention/qRope/cos"]')
  ).toBeVisible();

  // 3. 最里层变量卡双击不跳入详情页（“只是最里面点不进去”）
  await page.locator('[data-tensor-node="inf/layers/layer3/attention/qRope/cos"]').dblclick();
  await expect(page.locator('.tensor-detail-page, .dspark-detail-page')).toHaveCount(0);
  await expect(
    page.locator('[data-tensor-node="inf/layers/layer3/attention/qRope/cos"]')
  ).toBeVisible();

  // 4. 切换到训练变量流，展开混合损失并验证 5 层串联展开
  await page.getByRole('tab', { name: '训练' }).click();
  await expect(page.locator('[data-tensor-node="trn/tokens"]')).toBeVisible();
  await page
    .locator('[data-tensor-node="trn/loss"]')
    .getByRole('button', { name: /展开 位置衰减混合损失/ })
    .click();
  await expect(page.locator('[data-tensor-node="trn/loss/alpha_detach"]')).toBeVisible();
  await expect(page.locator('[data-tensor-node="trn/loss/total"]')).toBeVisible();

  await page.getByLabel('收起全部模块').click();
  await page
    .locator('[data-tensor-node="trn/layers"]')
    .getByRole('button', { name: /展开 第 1–5 层/ })
    .click();
  await page.getByRole('button', { name: '展开全部 5 层串联' }).click();
  await expect(page.locator('[data-tensor-node="trn/layers/layer1"]')).toBeVisible();
  await expect(page.locator('[data-tensor-node="trn/layers/layer5"]')).toBeVisible();

  expect(pageErrors).toEqual([]);
});
