import { test, expect, type Page } from "@playwright/test";

async function open(page: Page, id: string) {
  await page.goto("/");
  await page.getByRole("button", { name: /^模型架构/ }).click();
  await page.getByLabel("模型家族", { exact: true }).selectOption("qwen");
  await page.getByLabel("具体模型").selectOption(id);
}
async function expand(page: Page, title: string) {
  await page.getByRole("button", { name: "展开目录 " + title, exact: true }).first().click();
}
async function audit(page: Page, name: string) {
  await expect(page.locator(".katex-error")).toHaveCount(0);
  await page.waitForTimeout(250);
  expect(await page.locator(".tensor-card-formula").evaluateAll((elements) =>
    elements.filter((e) => e.scrollWidth > e.clientWidth + 2).map((e) => e.getAttribute("aria-label")))).toEqual([]);
  await page.screenshot({ path: `output/qwen-0.1.45/${name}.png` });
}

test("十三个 Qwen 型号正常选择、重载与原模型回归", async ({ page }) => {
  const errors: string[] = []; page.on("pageerror", (error) => errors.push(error.message));
  await open(page, "qwen3-0.6b");
  const select = page.getByLabel("具体模型");
  const ids = await select.locator("option").evaluateAll((nodes) => nodes.map((n) => (n as HTMLOptionElement).value).filter(Boolean));
  expect(ids).toHaveLength(13);
  for (const id of ids) {
    await select.selectOption(id);
    await expect(page.locator('[data-tensor-node="qwen/head"]')).toHaveCount(1);
    await expect(page.locator(".tensor-outline-heading strong")).toContainText("Qwen");
    await audit(page, id);
  }
  await page.reload(); await page.getByRole("button", { name: /^模型架构/ }).click();
  await expect(page.getByLabel("模型家族", { exact: true })).toHaveValue("qwen");
  await page.getByLabel("模型家族", { exact: true }).selectOption("minimind");
  await expect(page.locator("[data-tensor-node]")).toHaveCount(8);
  expect(errors).toEqual([]);
});

test("Qwen3 GQA、RoPE 与共享输出权重可深入", async ({ page }) => {
  await open(page, "qwen3-4b");
  await expand(page, "第 1–36 层 · Transformer 循环");
  await expand(page, "第 1 层 · GQA + SwiGLU");
  await expand(page, "GQA · Q/K 归一化注意力");
  await expect(page.locator('[data-tensor-node="qwen/main/layer1/attention/q"]')).toContainText("[2, 3, 32, 128]");
  await expand(page, "RoPE · 前后半配对 · 128 通道");
  await page.getByRole("button", { name: "定位 通道对频率与位置轴来源", exact: true }).first().click();
  await audit(page, "qwen3-rope");
  await page.getByRole("button", { name: "打开计算页 ↗", exact: true }).click();
  await expect(page.locator(".tensor-variable-explanation")).toContainText("频率");
  await expect(page.locator(".katex-error")).toHaveCount(0);
});

test("Next 递归缓存、MoE 模板与注意力层切换", async ({ page }) => {
  await open(page, "qwen3-next-80b-a3b");
  await expand(page, "第 1–48 层 · 3 层递归 + 1 层注意力 循环");
  await expand(page, "第 1–3 层 · Gated DeltaNet + MoE ×3");
  await expand(page, "第 1 层 · Gated DeltaNet + MoE");
  await expand(page, "Gated DeltaNet · 衰减与 Delta 状态更新");
  await expect(page.locator('[data-tensor-node="qwen/main/layer1/attention/stateNext"]')).toContainText("[2, 32, 128, 128]");
  await expand(page, "Qwen MoE · 512 选 10 + 1 门控共享");
  await expand(page, "同构专家模板 · SwiGLU");
  await audit(page, "next-delta-moe");
  await expand(page, "第 4 层 · Gated GQA + MoE");
  await expect(page.getByRole("button", { name: "Gated GQA · 门控分组查询注意力", exact: true })).toHaveCount(1);
});

test("Flash-Next n-gram、四分支与 QSA 块索引可展开", async ({ page }) => {
  await open(page, "qwen3.8-flash-next");
  await expand(page, "第 1–48 层 · 3 层递归 + 1 层注意力 循环");
  await expand(page, "第 1–3 层 · Gated DeltaNet + MoE ×3");
  await page.getByLabel("循环查看 递归 层").selectOption("2");
  await expand(page, "第 2 层 · Gated DeltaNet + MoE");
  await expand(page, "N-gram Embedding · 第 2 层查表记忆");
  await expect(page.locator('[data-tensor-node="qwen/main/layer2/ngram/convPast"]')).toContainText("[2, 10240, 9]");
  await audit(page, "flash-next-ngram");
  await expand(page, "第 4 层 · QSA + MoE");
  await expand(page, "QSA · 块级稀疏注意力");
  await expand(page, "QSA Indexer · 4 词块选择");
  await expect(page.locator('[data-tensor-node="qwen/main/layer4/attention/indexer/selected"]')).toHaveCount(1);
  await audit(page, "flash-next-qsa");
});

test("多模态前端、视觉层号与后续解码位置", async ({ page }) => {
  await open(page, "qwen3.6-27b");
  for (const media of ["image", "video"] as const) {
    await page.getByRole("tab", { name: "视图", exact: true }).click();
    await page.getByLabel("Qwen 输入示例").selectOption(media);
    await expect(page.locator(".tensor-stage-footer")).toContainText(media === "image" ? "T=69" : "T=147");
    await page.getByRole("tab", { name: "结构", exact: true }).click();
    await expand(page, "Qwen Vision · 图像 / 视频编码前端");
    await expand(page, "ViT 层循环 ×27");
    await page.getByLabel("循环查看 编码器 层").selectOption("1");
    await expand(page, "第 1 层视觉 Transformer");
    await audit(page, "vision-" + media);
    await page.getByLabel("循环查看 编码器 层").selectOption("27");
    await expect(page.getByRole("button", { name: "第 27 层视觉 Transformer", exact: true })).toHaveCount(1);
    await page.getByRole("tab", { name: "推理", exact: true }).click();
    await page.getByRole("button", { name: "从空缓存开始", exact: true }).click();
    await page.getByRole("button", { name: "查看下一步（输入 1 词）", exact: true }).click();
    await expect(page.locator(".tensor-stage-footer")).toContainText(media === "image" ? "历史=69" : "历史=147");
    await expect(page.locator('[data-tensor-node="qwen/vision"]')).toHaveCount(0);
    await page.getByRole("button", { name: "恢复本次配置", exact: true }).click();
    await page.getByRole("tab", { name: "结构", exact: true }).click();
    await page.getByRole("button", { name: "收起全部模块", exact: true }).click();
  }
});

test("四层循环竖直对齐、左侧回接、末组退出与位置依赖持续可见", async ({ page }) => {
  await open(page, "qwen3.8-flash-next");
  await expect(page.locator('.react-flow__edge[data-id^="qwen/positions>"]')).toHaveCount(1);
  await expand(page, "第 1–48 层 · 3 层递归 + 1 层注意力 循环");
  const main = page.locator('[data-tensor-node="qwen/main"]');
  await expect(main).toContainText("整组重复 12 次");
  await expect(main).toContainText("N-gram Embedding 仅第 2 层执行一次");
  const centers = await page.locator('[data-tensor-node="qwen/main/x"], [data-tensor-node="qwen/main/delta"], [data-tensor-node="qwen/main/layer4"], [data-tensor-node="qwen/main/out"]').evaluateAll(elements => elements.map(e => {
    const r = e.getBoundingClientRect(); return r.x + r.width / 2;
  }));
  expect(Math.max(...centers) - Math.min(...centers)).toBeLessThan(1);
  await expect(main.locator(':scope > .tensor-repeat-arrow > path')).toHaveAttribute("d", /H 36 V/);
  await audit(page, "grouped-first-cycle");
  await expand(page, "第 1–3 层 · Gated DeltaNet + MoE ×3");
  await page.getByLabel("循环查看 递归 层").selectOption("2");
  await expand(page, "第 2 层 · Gated DeltaNet + MoE");
  await expect(page.getByRole("button", { name: "N-gram Embedding · 第 2 层查表记忆", exact: true })).toHaveCount(1);
  await page.getByLabel("循环查看 主干 组").selectOption("5");
  await expect(page.locator('[data-tensor-node="qwen/main/layer6"]')).toHaveAttribute("data-expanded", "true");
  await expect(page.locator('[data-tensor-node$="/ngram"]')).toHaveCount(0);
  await page.getByLabel("循环查看 主干 组").selectOption("45");
  await expect(page.getByRole("button", { name: "第 48 层 · QSA + MoE", exact: true })).toHaveCount(1);
  await expect(main.locator(':scope > .tensor-repeat-arrow > path')).toHaveCount(0);
  await expect(main).toContainText("向下退出");
  await expect(page.locator('.react-flow__edge[data-id^="qwen/positions>"]')).toHaveCount(1);
});
