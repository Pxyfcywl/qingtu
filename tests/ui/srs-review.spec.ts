import { test, expect } from '@playwright/test';

test('首页右上角「今日回顾」：优先抽取最近新增未入卡题目（每日 10 道）、Q/A 展开、四档评分同日重练且不篡改知识网络手动 ✕/○/✓', async ({
  page,
}) => {
  const pageErrors: string[] = [];
  page.on('pageerror', err => pageErrors.push(err.message));

  await page.goto('/');
  await expect(page.locator('.library-home')).toBeVisible();
  await expect(page.locator('.home-review-widget')).toBeVisible();

  // 1. 新建知识网络并依次添加 2 道追问（第 2 道带完整 Markdown + 公式答案，且手动标为 ✕）
  await page.getByRole('button', { name: /创建新的知识网络/ }).click();
  await expect(page.locator('.network-workspace')).toBeVisible();
  // 知识网络顶栏已去掉「Markdown 编辑」与「网络演示」冗余按钮
  await expect(page.locator('header.topbar').getByRole('button', { name: /Markdown 编辑/ })).toHaveCount(0);
  await expect(page.locator('header.topbar').getByRole('button', { name: /网络演示/ })).toHaveCount(0);

  await page.getByLabel('核心事项标题').fill('dspark 源码阅读');

  await page.getByRole('button', { name: /追问新问题/ }).click();
  await page.getByLabel('问题标题').fill('较早加入的问题：为什么要做 QKNorm？');

  await page.getByRole('button', { name: /追问新问题/ }).click();
  await page.getByLabel('问题标题').fill('最新加入的问题：残差重采样怎么保证分布无损？');
  // 确认手动状态为 ✕ (未理清)
  await expect(page.getByRole('radio', { name: '未理清' })).toHaveAttribute('aria-checked', 'true');

  // 为最新问题填写含公式的 Markdown 答案
  await page.getByRole('button', { name: /展开全文/ }).click();
  await expect(page.locator('.markdown-workspace')).toBeVisible();
  await page.locator('.markdown-workspace .editor-content').first().click();
  await page.keyboard.type('从残差分布 $\\max(0, P - Q)$ 归一化重采样补偿被拒概率质量。');
  await page.getByRole('button', { name: '返回知识网络' }).click();

  // 2. 回到首页：右上角「今日回顾」实时显示待答 2 题（新题 2 · 重练 0 · 复习 0）
  await page.getByRole('button', { name: '首页' }).click();
  const widget = page.locator('.home-review-widget');
  await expect(widget).toContainText('待答 2 题');
  await expect(widget).toContainText('新题 2');
  await widget.click();

  // 3. 进入今日回顾：第 1 道必须是「最新加入的问题」！
  await expect(page.locator('.srs-workspace')).toBeVisible();
  await expect(page.locator('.srs-question-title')).toHaveText(
    '最新加入的问题：残差重采样怎么保证分布无损？'
  );

  // 点击「显示答案」后展示 A 区域与四档评分按钮（完全忘记 / 记住一半 / 能说出来 / 轻轻松松）
  await page.getByRole('button', { name: /显示答案/ }).click();
  await expect(page.locator('.srs-answer-section')).toContainText('归一化重采样');
  await expect(page.locator('[data-srs-rate="again"]')).toContainText('完全忘记');
  await expect(page.locator('[data-srs-rate="hard"]')).toContainText('记住一半');
  await expect(page.locator('[data-srs-rate="good"]')).toContainText('能说出来');
  await expect(page.locator('[data-srs-rate="easy"]')).toContainText('轻轻松松');

  // 4. 点第 2 档「记住一半」：该题转入「今日重练 1」，先切到下一道新题，新题答完后今天必须重练刚那道「记住一半」！
  await page.locator('[data-srs-rate="hard"]').click();
  await expect(page.locator('.srs-counter.is-learning')).toContainText('1');
  await expect(page.locator('.srs-question-title')).toHaveText(
    '较早加入的问题：为什么要做 QKNorm？'
  );

  // 第 2 道题直接点「轻轻松松」毕业
  await page.getByRole('button', { name: /显示答案/ }).click();
  await page.locator('[data-srs-rate="easy"]').click();

  // 此时刚才点了「记住一半」的题自动回到桌面继续今日重练！
  await expect(page.locator('.srs-question-title')).toHaveText(
    '最新加入的问题：残差重采样怎么保证分布无损？'
  );
  await expect(page.locator('.srs-phase-badge')).toContainText('今日重练');

  // 再次显示答案并点「能说出来」过关 -> 今日全部完成！
  await page.getByRole('button', { name: /显示答案/ }).click();
  await page.locator('[data-srs-rate="good"]').click();
  await expect(page.locator('.srs-empty-card.is-done')).toContainText('今日回顾已全部完成');

  // 5. 切回知识网络检查：Anki 答题完全没有篡改节点原本的手动 ✕ 标记！
  await page.getByRole('button', { name: /切换到 dspark 源码阅读/ }).click();
  const latestCard = page
    .locator('.network-node-card')
    .filter({ hasText: '最新加入的问题' });
  await expect(latestCard.locator('.net-mastery-mark')).toHaveText('✕');

  expect(pageErrors).toEqual([]);
});
