import { test, expect, type Page } from "@playwright/test";

async function open(page: Page, id: string) {
  await page.goto("/");
  await page.getByRole("button", { name: /^模型架构/ }).click();
  await page.getByLabel("模型家族", { exact: true }).selectOption("kimi");
  await page.getByLabel("具体模型").selectOption(id);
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
        .filter((e) => e.scrollWidth > e.clientWidth + 2)
        .map((e) => ({
          title: e.getAttribute("aria-label"),
          width: e.clientWidth,
          scroll: e.scrollWidth,
        })),
    );
  expect(overflow).toEqual([]);
  await page.screenshot({ path: `output/family-loops-0.1.46/${name}.png` });
}

test("minimind 初始名称与只读当前模型显示", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: /^模型架构/ }).click();
  await expect(page.getByLabel("模型家族", { exact: true })).toHaveValue(
    "minimind",
  );
  await expect(page.getByLabel("具体模型")).toHaveValue("minimind-v1");
  await expect(page.locator(".tensor-outline-heading strong")).toHaveText(
    "minimind-v1",
  );
  await page.getByRole("tab", { name: "视图", exact: true }).click();
  await expect(page.getByLabel("当前模型")).toHaveText("minimind-v1");
  await expect(page.getByLabel("切换模型架构")).toHaveCount(0);
  await expect(page.getByLabel("当前模型")).toHaveJSProperty(
    "tagName",
    "OUTPUT",
  );
  await page.screenshot({ path: "output/family-loops-0.1.46/current-model.png" });
});

test("七个 Kimi 从家族选择载入，视图与结构显示同一模型并可重开", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await open(page, "kimi-k2");
  for (const id of [
    "kimi-k2",
    "kimi-linear-48b-a3b",
    "kimi-k2.5",
    "kimi-k2.6",
    "kimi-k2.7-code",
    "kimi-k3",
    "kimi-k3.1-pro",
  ]) {
    await page.getByLabel("具体模型").selectOption(id);
    await expect(page.locator('[data-tensor-node="kimi/head"]')).toHaveCount(1);
    const title = await page
      .locator(".tensor-outline-heading strong")
      .textContent();
    await audit(page, id);
    await page.getByRole("tab", { name: "视图", exact: true }).click();
    await expect(page.getByLabel("当前模型")).toHaveText(title!);
    await expect(page.getByLabel("切换模型架构")).toHaveCount(0);
    await page.getByRole("tab", { name: "结构", exact: true }).click();
  }
  await page.reload();
  await page.getByRole("button", { name: /^模型架构/ }).click();
  await expect(page.getByLabel("具体模型")).toHaveValue("kimi-k3.1-pro");
  await page.getByLabel("模型家族", { exact: true }).selectOption("minimind");
  await page.getByLabel("具体模型").selectOption("minimind-v1");
  await expect(page.locator("[data-tensor-node]")).toHaveCount(8);
  expect(errors).toEqual([]);
});

test("K2 YaRN 的频率、相邻通道与输出重排可展开", async ({ page }) => {
  await open(page, "kimi-k2");
  await expand(page, "第 1–1 层 · 稠密前馈");
  await expand(page, "第 1 层 · MLA + SwiGLU");
  await expand(page, "MLA-192 · 压缩缓存");
  await page
    .getByRole("button", {
      name: "展开目录 YaRN RoPE · 相邻配对 · 64 通道",
      exact: true,
    })
    .first()
    .click();
  await audit(page, "k2-yarn");
  await page
    .getByRole("button", { name: "定位 每个通道对的频率", exact: true })
    .click();
  await page.getByRole("button", { name: "打开计算页 ↗", exact: true }).click();
  await expect(page.locator(".tensor-variable-explanation")).toContainText(
    "转数边界",
  );
  await expect(page.locator(".katex-error")).toHaveCount(0);
});

test("Kimi Linear 的 KDA 与无旋转共享分支可切换", async ({ page }) => {
  await open(page, "kimi-linear-48b-a3b");
  await expand(page, "首组 · 第 1–4 层");
  await expand(page, "第 2–3 层 · KDA + MoE ×2");
  await expand(page, "第 2 层 · KDA + MoE");
  await expand(page, "KDA · 通道遗忘与 Delta 状态更新");
  await expect(
    page.locator('[data-tensor-node="kimi/moe/layer2/attention/stateNext"]'),
  ).toContainText("[2, 32, 128, 128]");
  await audit(page, "linear-kda");
  await page.getByLabel("循环查看 首组 层").selectOption("4");
  await expect(
    page.locator('[data-tensor-node="kimi/moe/layer4/attention"]'),
  ).toContainText("NoPE MLA-192");
  await expect(
    page.locator(
      '[data-tensor-node="kimi/moe/layer4/attention/positionCache"]',
    ),
  ).toContainText("64");
  await expect(
    page.locator('[data-tensor-node="kimi/moe/layer4/attention/qRope"]'),
  ).toHaveCount(0);
  await audit(page, "linear-mla");
});

test("K3 的深度残差、潜空间专家与 SiTU 可展开", async ({ page }) => {
  await open(page, "kimi-k3");
  await expand(page, "首个残差块 · 第 1–12 层");
  await expand(page, "第 2–3 层 · KDA + LatentMoE ×2");
  await expand(page, "第 2 层 · KDA + LatentMoE");
  await page
    .getByRole("button", {
      name: "展开目录 Attention Residuals · 深度方向选择",
      exact: true,
    })
    .first()
    .click();
  await audit(page, "k3-attnres");
  await expand(page, "Kimi LatentMoE · 896 选 16 + 2 共享");
  await expand(page, "896 个独立专家");
  await expand(page, "同构专家模板 · SiTU");
  await expect(
    page.locator('[data-tensor-node="kimi/moe/layer2/moe/experts/e0/upBound"]'),
  ).toHaveCount(1);
  await audit(page, "k3-latent-moe");
  await expand(page, "第 13–93 层 · 十二层残差块与末块");
  await page.getByLabel("循环查看 主干 层").selectOption("13");
  await expand(page, "第 13 层 · KDA + LatentMoE");
  await expect(
    page.locator('[data-tensor-node="kimi/moe/layer13/bankAppend"]'),
  ).toHaveCount(1);
});

test("K3.1 的 DSA 索引器与主注意力输出门", async ({ page }) => {
  await open(page, "kimi-k3.1-pro");
  await expand(page, "首个残差块 · 第 1–12 层");
  await page.getByLabel("循环查看 首组 层").selectOption("4");
  await expand(page, "第 4 层 · Gated MLA + DSA + LatentMoE");
  await expand(page, "NoPE Gated MLA-192 + DSA · 压缩缓存");
  await expand(page, "DSA 索引器 · 32 头 · Top-2048");
  await expect(
    page.locator('[data-tensor-node="kimi/moe/layer4/attention/outputGated"]'),
  ).toHaveCount(1);
  await expect(
    page.locator(
      '[data-tensor-node="kimi/moe/layer4/attention/indexer/qRope"]',
    ),
  ).toHaveCount(0);
  await audit(page, "k31-dsa");
});

test("MoonViT 两代视觉前端、媒体计数与下一步历史", async ({ page }) => {
  for (const [id, media, total, title] of [
    ["kimi-k2.5", "video", 270, "视频前端 · MoonViT-3D"],
    ["kimi-k3", "image", 267, "图像前端 · MoonViT-V2"],
  ] as const) {
    await open(page, id);
    await page.getByRole("tab", { name: "视图", exact: true }).click();
    await page.getByLabel("Kimi 输入示例").selectOption(media);
    await expect(page.locator(".tensor-stage-footer")).toContainText(
      `T=${total}`,
    );
    await page.getByRole("tab", { name: "结构", exact: true }).click();
    await expand(page, title);
    await expand(page, "27 层视觉 Transformer · 2D RoPE");
    await audit(page, `${id}-${media}`);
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
    await expect(page.locator('[data-tensor-node="kimi/vision"]')).toHaveCount(
      0,
    );
  }
});
