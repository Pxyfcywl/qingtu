import { test, expect } from '@playwright/test';

test('右键文字评论支持无图标栏极简 Markdown 编辑、富文本/公式粘贴与浏览态渲染交互', async ({
  page,
}) => {
  const pageErrors: string[] = [];
  page.on('pageerror', err => pageErrors.push(err.message));

  await page.goto('/');
  await expect(page.locator('.library-home')).toBeVisible();
  await page.getByRole('button', { name: /创建新的知识网络/ }).click();
  await expect(page.locator('.network-workspace')).toBeVisible();
  await page.getByRole('button', { name: /展开全文/ }).click();
  await expect(page.locator('.markdown-workspace')).toBeVisible();

  const mainEditor = page.locator('.markdown-workspace .editor-content').first();
  await mainEditor.click();
  await page.keyboard.type('但它的中间维度会被缩小以保持参数量守恒。');

  // 选中“中间维度会被缩小”并按右键打开菜单 -> 点击「评论」
  await page.evaluate(() => {
    const p = document.querySelector('.markdown-workspace .editor-content p');
    const textNode = p?.firstChild;
    if (!textNode) throw new Error('missing paragraph text');
    const range = document.createRange();
    range.setStart(textNode, 3);
    range.setEnd(textNode, 11);
    const sel = window.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(range);
  });
  await mainEditor.click({ button: 'right' });
  const menu = page.getByRole('menu', { name: '正文右键菜单' });
  await expect(menu).toBeVisible();
  await menu.getByRole('menuitem', { name: '评论' }).click();

  // 1. 评论框打开：包含 Tiptap Markdown 编辑区，且顶部没有普通编辑器的多图标工具栏
  const popover = page.getByRole('dialog', { name: '文字评论' });
  await expect(popover).toBeVisible();
  await expect(popover.locator('.editor-tools, .markdown-format-tools')).toHaveCount(0);
  const cmEditor = popover.locator('.comment-md-prosemirror');
  await expect(cmEditor).toBeVisible();

  // 2. 在评论框内粘贴包含加粗、行内代码、数学公式与待办列表的 Markdown
  await cmEditor.click();
  await page.evaluate(() => {
    const target = document.querySelector('.comment-md-prosemirror');
    if (!target) throw new Error('missing comment prosemirror');
    const dt = new DataTransfer();
    dt.setData(
      'text/plain',
      '通常取 $\\frac{2}{3}$ 标准 **FFN** 的 `intermediate_size`：\n\n- [ ] 核对门控矩阵维度'
    );
    const evt = new ClipboardEvent('paste', {
      clipboardData: dt,
      bubbles: true,
      cancelable: true,
    });
    target.dispatchEvent(evt);
  });

  // 编辑态已即时渲染为加粗、行内代码、KaTeX 公式与待办复选框！
  await expect(cmEditor.locator('strong')).toHaveText('FFN');
  await expect(cmEditor.locator('code')).toHaveText('intermediate_size');
  await expect(cmEditor.locator('.katex')).toBeVisible();
  await expect(cmEditor.locator('input[type="checkbox"]')).toHaveCount(1);

  // 点击保存（或 ⌘Enter）
  await popover.getByRole('button', { name: '保存' }).click();
  await expect(popover).toHaveCount(0);

  // 3. 正文中生成彩虹虚线批注 span；单击后在浏览态气泡中完整渲染 Markdown（粗体、代码、公式、可交互待办）
  const commentedSpan = page.locator('.markdown-workspace .rich-comment').first();
  await expect(commentedSpan).toHaveText('中间维度会被缩小');
  await commentedSpan.click();

  const viewPopover = page.getByRole('dialog', { name: '文字评论' });
  await expect(viewPopover).toBeVisible();
  await expect(viewPopover.locator('.comment-popover-body strong')).toHaveText('FFN');
  await expect(viewPopover.locator('.comment-popover-body code')).toHaveText('intermediate_size');
  await expect(viewPopover.locator('.comment-popover-body .katex')).toBeVisible();

  // 在浏览态直接勾选评论内的待办任务，状态实时持久化
  const checkbox = viewPopover.locator('.comment-popover-body input[type="checkbox"]');
  await expect(checkbox).not.toBeChecked();
  await checkbox.click();
  await expect(checkbox).toBeChecked();

  expect(pageErrors).toEqual([]);
});
