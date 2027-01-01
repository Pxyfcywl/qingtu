import { test, expect, type Page } from "@playwright/test";

async function openGlm(page: Page, id: string) {
  await page.goto("/");
  await page.getByRole("button", { name: /^模型架构/ }).click();
  await page.getByLabel("模型家族", { exact: true }).selectOption("glm");
  await page.getByLabel("具体模型", { exact: true }).selectOption(id);
}
async function expand(page: Page, title: string) {
  await page
    .getByRole("button", { name: "展开目录 " + title, exact: true })
    .click();
}
async function audit(page: Page, name: string) {
  await expect(page.locator(".katex-error")).toHaveCount(0);
  await page.waitForTimeout(250);
  const overflow = await page
    .locator(".tensor-card-formula")
    .evaluateAll((elements) =>
      elements
        .filter((element) => element.scrollWidth > element.clientWidth + 2)
        .map((element) => ({
          title: element.getAttribute("aria-label"),
          width: element.clientWidth,
          scroll: element.scrollWidth,
        })),
    );
  expect(overflow).toEqual([]);
  await page.screenshot({ path: `output/family-loops-0.1.46/${name}.png` });
}

test("两级模型选择切换全部 GLM，重开保留原架构", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/");
  await page.getByRole("button", { name: /^模型架构/ }).click();
  const original = await page
    .locator(".tensor-outline-heading strong")
    .textContent();
  await page.getByLabel("模型家族", { exact: true }).selectOption("glm");
  await expect(page.locator(".tensor-outline-heading strong")).toHaveText(
    original!,
  );
  await expect(page.getByLabel("具体模型").locator("option")).toHaveCount(8);
  for (const id of [
    "glm-4.5",
    "glm-4.5-air",
    "glm-4.7",
    "glm-5",
    "glm-5.1",
    "glm-5.2",
    "glm-5.3-flash",
  ]) {
    await page.getByLabel("具体模型").selectOption(id);
    await expect(page.getByLabel("模型家族", { exact: true })).toHaveValue(
      "glm",
    );
    await expect(page.locator('[data-tensor-node="glm/head"]')).toHaveCount(1);
    await audit(page, id);
  }
  await page.reload();
  await page.getByRole("button", { name: /^模型架构/ }).click();
  await expect(page.getByLabel("具体模型")).toHaveValue("glm-5.3-flash");
  await page.getByLabel("模型家族", { exact: true }).selectOption("deepseek");
  await expect(page.getByLabel("具体模型").locator("option")).toHaveCount(7);
  await page.getByLabel("具体模型").selectOption("deepseek-v3");
  await expect(page.locator(".tensor-outline-heading strong")).toContainText(
    "DeepSeek-V3",
  );
  await page.getByRole("tab", { name: "视图", exact: true }).click();
  await expect(page.getByLabel("当前模型")).toContainText("DeepSeek-V3");
  await expect(page.getByLabel("切换模型架构")).toHaveCount(0);
  await page.getByRole("tab", {name:"结构",exact:true}).click();
  await page.getByLabel("模型家族",{exact:true}).selectOption("minimind");
  await page.getByLabel("具体模型").selectOption("minimind-v1");
  await expect(page.locator(".tensor-outline-heading strong")).toHaveText(original!);
  await expect(page.locator("[data-tensor-node]")).toHaveCount(8);
  expect(errors).toEqual([]);
});

test("GQA 的前后半旋转可展开并进入元素计算页", async ({ page }) => {
  await openGlm(page, "glm-4.5");
  await expand(page, "第 1–3 层 · 稠密前馈");
  await expand(page, "第 1 层 · GQA + SwiGLU");
  await expand(page, "GQA · 96 Q / 8 KV");
  await page
    .getByRole("button", {
      name: "展开目录 RoPE · 前后半配对 · 64 通道",
      exact: true,
    })
    .first()
    .click();
  await audit(page, "glm45-rope");
  await page
    .getByRole("button", { name: "定位 取通道对、乘加并放回", exact: true })
    .click();
  await page.getByRole("button", { name: "打开计算页 ↗", exact: true }).click();
  await expect(page.locator(".tensor-variable-explanation")).toContainText(
    "前后半",
  );
  await expect(page.getByLabel("计算参数 D")).toHaveCount(0);
  await expect(page.locator(".katex-error")).toHaveCount(0);
  await page.screenshot({ path: "output/family-loops-0.1.46/glm45-detail.png" });
});

test("IndexShare 按层号切换共享来源，MLA 支持两种执行形式", async ({
  page,
}) => {
  await openGlm(page, "glm-5.2");
  await expand(page, "第 4–78 层 · 索引刷新与共享 + MoE");
  await expand(page, "第 4–6 层 · 共享第 3 层索引 + MoE ×3");
  await expand(page, "第 4 层 · DSA + MoE");
  await expand(page, "MLA-256 + DSA · IndexShare");
  await expect(
    page.locator('[data-tensor-node="glm/moe/layer4/attention/indexShare"]'),
  ).toContainText("第 3 层");
  await page.getByLabel("循环查看 MoE 层").selectOption("8");
  await expect(
    page.locator('[data-tensor-node="glm/moe/layer8/attention/indexShare"]'),
  ).toContainText("第 7 层");
  await audit(page, "glm52-indexshare");
  await page.getByRole("tab", { name: "视图", exact: true }).click();
  await page.getByLabel("MLA 执行形式").selectOption("explicit");
  await expect(
    page.locator('[data-tensor-node="glm/moe/layer8/attention/expandedKey"]'),
  ).toHaveCount(1);
  await expect(page.locator(".katex-error")).toHaveCount(0);
});

test("GLM5.3 的 KDA 状态与 NoPE 池化索引可分别展开", async ({ page }) => {
  await openGlm(page, "glm-5.3-flash");
  await expand(page, "第 1–3 层 · KDA + 稠密前馈 ×3");
  await expand(page, "第 1 层 · KDA + SwiGLU");
  await expand(page, "mHC · 注意力");
  await expand(page, "KDA · 通道遗忘与 Delta 状态更新");
  await expect(
    page.locator(
      '[data-tensor-node="glm/dense/layer1/attention/core/stateNext"]',
    ),
  ).toContainText("[2, 64, 128, 128]");
  await audit(page, "glm53-kda");
  await page.getByRole("button", { name: "收起全部模块", exact: true }).click();
  await expand(page, "第 4–45 层 · KDA / DSA 与 MoE");
  await expand(page, "第 4 层 · DSA + MoE");
  await expand(page, "mHC · 注意力");
  await expand(page, "NoPE MLA + 池化 DSA · 压缩缓存");
  await expand(page, "池化索引器 · 4 词一组 + 可见尾部");
  await expect(
    page.locator(
      '[data-tensor-node="glm/moe/layer4/attention/core/indexer/expand"]',
    ),
  ).toContainText("2051");
  await audit(page, "glm53-dsa");
  await page.getByLabel("循环查看 MoE 层").selectOption("45");
  await expect(
    page.locator('[data-tensor-node="glm/moe/layer45/attention/core"]'),
  ).toContainText("KDA");
});

test("图像与视频跨度进入预填充，下一步沿用完整历史", async ({ page }) => {
  await openGlm(page, "glm-5.3-flash");
  for (const [media, total] of [
    ["image", 261],
    ["video", 529],
  ] as const) {
    await page
      .getByRole("button", { name: "收起全部模块", exact: true })
      .click();
    await page.getByRole("tab", { name: "视图", exact: true }).click();
    await page.getByLabel("GLM 输入示例").selectOption(media);
    await expect(page.locator(".tensor-stage-footer")).toContainText(
      `T=${total}`,
    );
    await page.getByRole("tab", { name: "结构", exact: true }).click();
    await expand(
      page,
      media === "image"
        ? "图像前端 · GLM-5.3-Flash ViT"
        : "视频前端 · GLM-5.3-Flash ViT",
    );
    await expand(page, "24 层视觉 Transformer · 2D RoPE");
    await audit(page, `glm53-${media}`);
    await page.getByRole("tab", { name: "推理", exact: true }).click();
    await page
      .getByRole("button", { name: "从空缓存开始", exact: true })
      .click();
    await page
      .getByRole("button", { name: /下一步/ })
      .first()
      .click();
    await expect(page.locator(".tensor-stage-footer")).toContainText(
      `T=1 / 历史=${total}`,
    );
    await expect(page.locator('[data-tensor-node="glm/vision"]')).toHaveCount(
      0,
    );
  }
});
