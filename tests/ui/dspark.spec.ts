import { test, expect } from '@playwright/test';

test('DSpark 从左往右纯数学架构图：顶部拉伸椭圆、上下分格纯数学公式框、圆角变量改名框、×5/×7 循环框、单击流向高亮与双击居中可关闭说明弹窗', async ({
  page,
}) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));

  await page.goto('/');
  await expect(page.locator('.library-home')).toBeVisible();
  await expect(page.locator('.create-dspark-card')).toHaveCount(1);

  // 1. 进入 DSpark 从左往右架构图：无左栏无顶栏，顶部彩色机制椭圆、×5/×7 循环框、圆角变量框与上下分格公式框齐全
  await page.getByRole('button', { name: /DSpark 架构图/ }).click();
  await expect(page.locator('.dspark-workspace')).toBeVisible();
  await expect(page.locator('[data-stage-oval="输入与历史缓存"]')).toHaveCount(1);
  await expect(page.locator('[data-stage-oval="RoPE 旋转位置编码"]')).toHaveCount(1);
  await expect(page.locator('[data-loop-frame="×5"]')).toHaveCount(1);
  await expect(page.locator('[data-loop-frame="×7"]')).toHaveCount(1);
  await expect(page.locator('[data-var-node="inf/x_start"]')).toBeVisible();
  await expect(page.locator('[data-var-node="inf/I_draft"]')).toBeVisible();
  await expect(page.locator('[data-var-node="inf/X_noise"]')).toContainText('h_in');
  await expect(page.locator('[data-formula-node="inf/f_fcnorm"] .dspark-formula-lower')).toBeVisible();

  // 2. 单击圆角变量框触发上下游连线与节点追踪高亮
  await page.locator('[data-var-node="inf/H_ctx"]').click();
  await expect(page.locator('[data-var-node="inf/H_ctx"]')).toHaveClass(/trace-selected/);
  await expect(page.locator('[data-var-node="inf/C_raw"]')).toHaveClass(/trace-downstream/);

  // 3. 双击变量框弹出居中说明卡片（非左右侧抽屉），支持 × 按钮与 Esc 关闭
  await page.locator('[data-var-node="inf/H_ctx"]').dblclick();
  const dialog = page.getByRole('dialog', { name: 'H_ctx' });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('extract_context_feature');
  await expect(dialog).toContainText('各维轴物理含义');
  await dialog.getByRole('button', { name: '关闭说明卡片' }).click();
  await expect(dialog).toHaveCount(0);

  // 双击上下分格公式框同样弹出居中说明卡片并支持 Esc 关闭
  await page.locator('[data-formula-node="inf/f_fcnorm"]').dblclick();
  const formulaDialog = page.getByRole('dialog');
  await expect(formulaDialog).toBeVisible();
  await expect(formulaDialog).toContainText('纯数学计算表达式');
  await page.keyboard.press('Escape');
  await expect(formulaDialog).toHaveCount(0);

  // 4. 切换「全局总览」与「训练」视图及模型尺寸
  await page.getByRole('button', { name: '全局总览' }).click();
  await expect(page.locator('[data-var-node="inf/y_committed"]')).toBeVisible();

  await page.getByRole('tab', { name: '训练' }).click();
  await expect(page.locator('[data-var-node="trn/input_ids"]')).toBeVisible();
  await expect(page.getByRole('button', { name: '全局总览' })).toBeVisible();
  await page.getByRole('button', { name: '全局总览' }).click();
  await expect(page.locator('[data-var-node="trn/L_total"]')).toBeVisible();

  await page.getByLabel('模型尺寸').selectOption('qwen3-8b');
  await expect(page.locator('[data-var-node="trn/L_total"]')).toBeVisible();

  expect(pageErrors).toEqual([]);
});
