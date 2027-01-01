import { test, expect, type Page } from "@playwright/test";

async function openModel(page: Page, id: string) {
  await page.goto("/");
  await page.getByRole("button", { name: /^模型架构/ }).click();
  await page.getByLabel("模型家族", { exact: true }).selectOption("deepseek");
  await page.getByLabel("具体模型").selectOption(id);
}
async function expand(page: Page, title: string) {
  await page
    .getByRole("button", { name: "展开目录 " + title, exact: true })
    .click();
}

test("新增五个 DeepSeek 型号可从正常入口载入、保存并恢复原图", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/");
  await page.getByRole("button", { name: /^模型架构/ }).click();
  await page.getByLabel("模型家族", { exact: true }).selectOption("deepseek");
  for (const [id, name] of [
    ["deepseek-v3", "DeepSeek-V3"],
    ["deepseek-v3.2", "DeepSeek-V3.2"],
    ["deepseek-v4-flash", "DeepSeek-V4-Flash"],
    ["deepseek-v4-pro", "DeepSeek-V4-Pro"],
    ["deepseek-v4.1-flash", "DeepSeek-V4.1-Flash"],
  ]) {
    await page.getByLabel("具体模型").selectOption(id);
    await expect(page.locator(".tensor-outline-heading strong")).toContainText(
      name,
    );
    await expect(page.locator(".tensor-endpoint-logits")).toContainText(
      "129,280",
    );
    await page.waitForTimeout(250);
    await page.screenshot({ path: `output/glm-0.1.42/regression-${id}.png` });
  }
  await page.reload();
  await page.getByRole("button", { name: /^模型架构/ }).click();
  await expect(page.getByLabel("具体模型")).toHaveValue(
    "deepseek-v4.1-flash",
  );
  await page.getByRole("tab", { name: "视图", exact: true }).click();
  await expect(page.getByLabel("当前模型")).toContainText("DeepSeek-V4.1-Flash");
  await expect(page.getByLabel("切换模型架构")).toHaveCount(0);
  await page.getByRole("tab", { name: "结构", exact: true }).click();
  await page.getByLabel("模型家族", {exact:true}).selectOption("minimind");
  await page.getByLabel("具体模型").selectOption("minimind-v1");
  await expect(page.locator("[data-tensor-node]")).toHaveCount(8);
  expect(errors).toEqual([]);
});

test("V3.2 的索引缓存、因果选择和 MLA 路径联动", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await openModel(page, "deepseek-v3.2");
  await expand(page, "第 1–3 层 · 稠密前馈");
  await expand(page, "第 1 层 · MLA + SwiGLU");
  await expand(page, "DSA + MLA · 压缩缓存");
  await expand(page, "DSA · Lightning Indexer · Top-2048");
  await expect(
    page.locator('[data-tensor-node="r1/dense/layer1/mla/indexer/cache"]'),
  ).toContainText("[2, 3, 128]");
  await page
    .getByRole("button", {
      name: "定位 索引器前 64 通道的位置旋转",
      exact: true,
    })
    .click();
  await page.getByRole("button", { name: "打开计算页 ↗", exact: true }).click();
  await expect(page.locator(".tensor-variable-explanation")).toContainText(
    "前后半配对",
  );
  await expect(page.locator(".katex-error")).toHaveCount(0);
  await page.getByRole("button", { name: "← 返回架构图", exact: true }).click();
  await page.getByRole("tab", { name: "视图", exact: true }).click();
  await page.getByLabel("MLA 执行形式").selectOption("explicit");
  await expect(
    page.locator('[data-tensor-node="r1/dense/layer1/mla"]'),
  ).toContainText("显式 K/V");
  expect(errors).toEqual([]);
});

test("V4 层号改变注意力压缩模式，专家采用共同模板", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await openModel(page, "deepseek-v4-flash");
  await expand(page, "第 1–3 层 · Hash 路由");
  await expand(page, "第 1–2 层 · SWA + Hash MoE ×2");
  await expand(page, "第 1 层 · SWA + Hash MoE");
  await expand(page, "mHC · 注意力");
  await expand(page, "SWA · SWA 128");
  await expect(
    page.locator('[data-tensor-node="ds/hash/layer1/attention/core/window"]'),
  ).toContainText("[2, 3, 512]");
  await page.getByLabel("循环查看 Hash 层").selectOption("3");
  await expect(
    page.locator('[data-tensor-node="ds/hash/layer3/attention/core"]'),
  ).toContainText("CSA");
  await expand(page, "KV 压缩器 · 4 倍重叠");
  await expect(
    page.locator(
      '[data-tensor-node="ds/hash/layer3/attention/core/compressor/nextState"]',
    ),
  ).toContainText("[2, 3, 1024]");
  await page.getByRole("button", { name: "收起全部模块", exact: true }).click();
  await expand(page, "第 4–43 层 · HCA / CSA 交替");
  await expand(page, "第 4 层 · HCA + MoE");
  await expand(page, "mHC · 前馈");
  await expand(page, "DeepSeekMoE · 256 选 6 + 1 共享");
  await expand(page, "256 个独立专家");
  await expand(page, "同构专家模板 · SwiGLU");
  await expect(
    page.locator(
      '[data-tensor-node="ds/main/layer4/ffn/moe/experts/e0/gateClamp"]',
    ),
  ).toHaveCount(1);
  await page
    .getByRole("button", { name: "定位 对选中专家加权相加", exact: true })
    .click();
  await page.getByRole("button", { name: "打开计算页 ↗", exact: true }).click();
  await expect(page.locator(".tensor-routing-selected button")).toHaveCount(6);
  await expect(page.locator(".katex-error")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("V4.1 图像前端进入语言骨干，解码共享 KV 与分层索引可展开", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await openModel(page, "deepseek-v4.1-flash");
  await page.getByRole("tab", { name: "视图", exact: true }).click();
  await page.getByLabel("启用图像输入示例").check();
  await expect(page.locator(".tensor-stage-footer")).toContainText("T=215");
  await page.getByRole("tab", { name: "结构", exact: true }).click();
  await expand(page, "图像前端 · DeepSeek-ViT + MLP");
  await expect(
    page.locator('[data-tensor-node="ds/vision/unshuffle"]'),
  ).toContainText("9216");
  await expand(page, "32 层视觉 Transformer · 双向注意力");
  await expect(
    page.locator('[data-tensor-node="ds/vision/vit/rope"]'),
  ).toHaveCount(1);
  await page.getByRole("button", { name: "收起全部模块", exact: true }).click();
  await expand(page, "因果解码器 · 第 21–40 层");
  await expand(page, "第 21 层 · Full + MoE");
  await expand(page, "Single-Pass mHC · 注意力");
  await expand(page, "CSA2 · Full · 压缩 1× + SWA 128");
  await expect(
    page.locator(
      '[data-tensor-node="ds/decoder/layer21/attention/core/sharedKV"]',
    ),
  ).toContainText("编码器");
  await expect(
    page.locator(
      '[data-tensor-node="ds/decoder/layer21/attention/core/candidates"]',
    ),
  ).toHaveCount(1);
  await page.getByLabel("循环查看 解码器 层").selectOption("26");
  await expect(
    page.locator(
      '[data-tensor-node="ds/decoder/layer26/attention/core/reuseIndices"]',
    ),
  ).toHaveCount(1);
  await expect(
    page.locator(
      '[data-tensor-node="ds/decoder/layer26/attention/core/indexQ"]',
    ),
  ).toHaveCount(0);
  await page.getByRole("tab", { name: "推理", exact: true }).click();
  await page.getByRole("button", { name: "从空缓存开始", exact: true }).click();
  await page
    .getByRole("button", { name: /下一步/ })
    .first()
    .click();
  await expect(page.locator(".tensor-stage-footer")).toContainText(
    "T=1 / 历史=215",
  );
  await expect(page.locator('[data-tensor-node="ds/vision"]')).toHaveCount(0);
  await expect(page.locator(".katex-error")).toHaveCount(0);
  expect(errors).toEqual([]);
});
