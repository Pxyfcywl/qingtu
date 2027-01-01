import { test, expect } from "@playwright/test";

test("R1 原图兼容、逐层展开、MLA 路径与路由示例", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/");
  await page.getByRole("button", { name: /^模型架构/ }).click();
  await expect(page.locator("[data-tensor-node]")).toHaveCount(8);
  await page
    .getByRole("button", { name: "DeepSeek-R1 ↗", exact: true })
    .click();
  await expect(page.locator("[data-tensor-node]")).toHaveCount(6);
  await page.waitForTimeout(400);
  await page.screenshot({ path: "output/r1/01-overview.png" });
  await page
    .getByRole("button", { name: "展开目录 第 1–3 层 · 稠密前馈", exact: true })
    .click();
  await page
    .getByRole("button", {
      name: "展开目录 第 1 层 · MLA + SwiGLU",
      exact: true,
    })
    .click();
  await page
    .getByRole("button", { name: "展开目录 MLA · 压缩缓存", exact: true })
    .click();
  await page
    .getByRole("button", {
      name: "展开目录 查询压缩、归一化与分支",
      exact: true,
    })
    .click();
  await page
    .getByRole("button", { name: "展开目录 YaRN RoPE", exact: true })
    .first()
    .click();
  await expect(
    page.locator('[data-tensor-node="r1/dense/layer1/mla/@query/rope/cos"]'),
  ).toHaveCount(1);
  await page.getByRole("tab", { name: "视图", exact: true }).click();
  await page.getByLabel("MLA 执行形式").selectOption("explicit");
  await expect(
    page.locator('[data-tensor-node="r1/dense/layer1/mla"]'),
  ).toContainText("显式 K/V");
  await page.getByLabel("MLA 执行形式").selectOption("absorbed");
  await page.getByRole("tab", { name: "结构", exact: true }).click();
  await page.getByRole("button", { name: "收起全部模块", exact: true }).click();
  await page
    .getByRole("button", {
      name: "展开目录 第 4–61 层 · MoE 前馈",
      exact: true,
    })
    .click();
  await page
    .getByRole("button", { name: "展开目录 第 4 层 · MLA + MoE", exact: true })
    .click();
  await page
    .getByRole("button", {
      name: "展开目录 DeepSeekMoE · 256 选 8 + 1 共享",
      exact: true,
    })
    .click();
  await page
    .getByRole("button", {
      name: "展开目录 路由评分、分组选择与混合系数",
      exact: true,
    })
    .click();
  await page
    .getByRole("button", {
      name: "定位 用原始亲和分数得到混合系数",
      exact: true,
    })
    .click();
  await page
    .getByRole("button", { name: "打开计算页 ↗", exact: true })
    .click();
  await expect(
    page.getByRole("region", { name: "MoE 路由示例实验" }),
  ).toBeVisible();
  await expect(page.getByLabel("示例专家 0", { exact: true })).toBeVisible();
  await page.getByLabel("示例选择偏置").fill("1.5");
  await expect(page.locator(".tensor-routing-selected")).toContainText(
    "专家 0",
  );
  await page.screenshot({ path: "output/r1/03-routing.png", fullPage: true });
  await page.locator(".tensor-routing-selected button").first().click();
  await expect(page.locator(".tensor-inspector-title")).toContainText("SwiGLU");
  await expect(page.locator(".katex-error")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("R1 缓存与位置跨步联动，模型切换保留原图", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: /^模型架构/ }).click();
  await page
    .getByRole("button", { name: "DeepSeek-R1 ↗", exact: true })
    .click();
  await page.getByRole("tab", { name: "推理", exact: true }).click();
  await page.getByRole("button", { name: "从空缓存开始", exact: true }).click();
  await expect(page.locator(".tensor-stage-footer")).toContainText("历史=0");
  await page
    .getByRole("button", { name: "下一步", exact: false })
    .first()
    .click();
  await expect(page.locator(".tensor-stage-footer")).toContainText(
    "T=1 / 历史=3",
  );
  await page.getByRole("tab", { name: "视图", exact: true }).click();
  await page.getByRole("tab",{name:"结构",exact:true}).click();
  await page.getByLabel("模型家族",{exact:true}).selectOption("minimind");
  await page.getByLabel("具体模型").selectOption("minimind-v1");
  await expect(page.locator("[data-tensor-node]")).toHaveCount(8);
});

test('重复层采用单层循环，输入与 logits 展示批次及词位置',async({page})=>{
  const errors:string[]=[];page.on('pageerror',error=>errors.push(error.message));
  await page.goto('/');await page.getByRole('button',{name:/^模型架构/}).click();
  await page.getByRole('button',{name:'DeepSeek-R1 ↗',exact:true}).click();
  await expect(page.locator('.tensor-token-batches>div')).toHaveCount(2);
  await expect(page.locator('.tensor-token-pill')).toHaveCount(6);
  await expect(page.locator('.tensor-logits-row')).toHaveCount(6);
  await expect(page.locator('.tensor-endpoint-logits')).toContainText('129,280');
  await page.waitForTimeout(450);await page.screenshot({path:'output/loop-0.1.40/01-overview.png'});
  await page.getByRole('button',{name:'展开目录 第 4–61 层 · MoE 前馈',exact:true}).click();
  const loop=page.locator('[data-tensor-node="r1/moe"]');
  await expect(loop.locator('.tensor-repeat-guide')).toContainText('重复 58 次');
  await expect(page.locator('[data-tensor-node^="r1/moe/layer"][data-module=true]')).toHaveCount(1);
  await expect(loop.locator('.tensor-repeat-arrow')).toHaveCount(1);
  await page.waitForTimeout(450);await page.screenshot({path:'output/loop-0.1.40/02-loop.png'});
  await page.getByLabel('循环查看 MoE 层').selectOption('60');
  await expect(page.locator('[data-tensor-node="r1/moe/layer60"]')).toHaveCount(1);
  await expect(page.locator('[data-tensor-node="r1/moe/x"]')).toContainText('H_59');
  await page.getByLabel('循环查看 MoE 层').selectOption('61');
  await expect(page.locator('[data-tensor-node="r1/moe/layer61"]')).toHaveCount(1);
  await expect(loop.locator('.tensor-repeat-arrow')).toHaveCount(0);
  await expect(page.locator('.katex-error')).toHaveCount(0);
  await page.getByRole('button',{name:'展开目录 第 61 层 · MLA + MoE',exact:true}).click();
  await page.getByRole('button',{name:'展开目录 MLA · 压缩缓存',exact:true}).click();
  await page.getByRole('button',{name:'展开目录 历史缓存、本步拼接与下一步状态',exact:true}).click();
  await expect(page.locator('[data-tensor-node="r1/moe/layer61/mla/@cache/C"]')).toContainText('[2, 5, 512]');
  expect(errors).toEqual([]);
});
