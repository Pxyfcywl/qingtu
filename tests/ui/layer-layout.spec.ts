import { test, expect, type Page } from "@playwright/test";

async function open(page: Page, family: string, model: string) {
  await page.goto("/");
  await page.getByRole("button", { name: /^模型架构/ }).click();
  await page.getByLabel("模型家族", { exact: true }).selectOption(family);
  await page.getByLabel("具体模型", { exact: true }).selectOption(model);
}

function node(page: Page, id: string) {
  return page.locator(`[data-tensor-node="${id}"]`);
}

async function expand(page: Page, id: string) {
  const item = node(page, id);
  const title = await item.locator(":scope > .tensor-card-header strong").textContent();
  await page.getByRole("button", { name: "展开目录 " + title, exact: true }).click();
  await expect(item).toHaveAttribute("data-expanded", "true");
}

async function capture(page: Page, name: string) {
  await expect(page.locator(".katex-error")).toHaveCount(0);
  await page.waitForTimeout(350);
  expect(await page.locator(".tensor-card-formula").evaluateAll(elements => elements.filter(element => element.scrollWidth > element.clientWidth + 2).map(element => element.getAttribute("aria-label")))).toEqual([]);
  await page.screenshot({ path: `output/family-loops-0.1.46/${name}.png` });
}

test("V4 两种型号按 HCA / CSA 两层组切换，末组包含主干最后的 CSA", async ({ page }) => {
  await open(page, "deepseek", "deepseek-v4-flash");
  for (const [model, count, last] of [["deepseek-v4-flash", 20, 43], ["deepseek-v4-pro", 29, 61]] as const) {
    await page.getByLabel("具体模型").selectOption(model);
    await expand(page, "ds/main");
    const main = node(page, "ds/main");
    await expect(main).toContainText(`整组重复 ${count} 次`);
    await expect(node(page, "ds/main/layer4")).toContainText("HCA");
    await expect(node(page, "ds/main/layer5")).toContainText("CSA");
    await main.locator(":scope > .tensor-repeat-guide select").selectOption(String(last - 1));
    await expect(node(page, `ds/main/layer${last}`)).toContainText("CSA");
    await expect(main.locator(":scope > .tensor-repeat-arrow > path")).toHaveCount(0);
    await capture(page, model + "-last-cycle");
  }
});

test("V4.1 的六层编码组、Engram 特例和解码索引状态来源", async ({ page }) => {
  await open(page, "deepseek", "deepseek-v4.1-flash");
  await expand(page, "ds/encoder");
  await expect(node(page, "ds/encoder/layer2")).toContainText("Engram");
  await expect(node(page, "ds/encoder/layer15")).toContainText("Engram");
  await expand(page, "ds/encoder/cycles");
  await node(page, "ds/encoder/cycles").locator(":scope > .tensor-repeat-guide select").selectOption("9");
  await expect(node(page, "ds/encoder/layer9")).toContainText("Full");
  await expect(node(page, "ds/encoder/cycles/reuse")).toContainText("第 10–14 层");
  await capture(page, "v41-encoder-groups");
  await page.getByRole("button", { name: "收起全部模块", exact: true }).click();
  await expand(page, "ds/decoder");
  await expand(page, "ds/decoder/cycles");
  await expect(page.locator('.react-flow__edge[data-id$=":out:ds/states/kv21"]').first()).toBeAttached();
  await expect(page.locator('.react-flow__edge[data-id$=":out:ds/states/pool21"]').first()).toBeAttached();
  await expect(page.locator('.react-flow__edge[data-id$=":out:ds/states/topk25"]').first()).toBeAttached();
  await node(page, "ds/decoder/cycles").locator(":scope > .tensor-repeat-guide select").selectOption("37");
  await expect(node(page, "ds/decoder/layer37")).toContainText("Reindex");
  await expect(page.locator('.react-flow__edge[data-id$=":out:ds/states/topk37"]').first()).toBeAttached();
  await capture(page, "v41-decoder-shared-states");
});

test("GLM5.2 索引刷新与三层共享分开显示，GLM5.3 保留尾层", async ({ page }) => {
  await open(page, "glm", "glm-5.2");
  await expand(page, "glm/moe");
  await expand(page, "glm/moe/cycles");
  await expect(node(page, "glm/moe/cycles")).toContainText("整组重复 18 次");
  await expect(page.locator('.react-flow__edge[data-id$=":out:glm/states/topk3"]').first()).toBeAttached();
  await expect(page.locator('.react-flow__edge[data-id$=":out:glm/states/topk7"]').first()).toBeAttached();
  await page.getByRole("button", { name: "第 7 层 · DSA + MoE", exact: true }).click();
  await page.locator('[title="查看跨层状态 TopK_L7"]').dblclick();
  await expect(page.locator(".tensor-inspector h2")).toHaveText("第 7 层 Top-K 位置编号");
  await page.getByRole("button", { name: "← 返回架构图", exact: true }).click();
  await page.getByRole("button", { name: "收起全部模块", exact: true }).click();
  await page.getByRole("button", { name: "切换计算页 第 7 层 Top-K 位置编号", exact: true }).click();
  await expect(page.locator(".tensor-inspector h2")).toHaveText("第 7 层 Top-K 位置编号");
  await page.getByRole("button", { name: "← 返回架构图", exact: true }).click();
  await expand(page, "glm/moe");
  await expand(page, "glm/moe/cycles");
  await node(page, "glm/moe/cycles").locator(":scope > .tensor-repeat-guide select").selectOption("75");
  await expect(node(page, "glm/moe/cycles/shared")).toContainText("第 76–78 层");
  await expect(page.locator('.react-flow__edge[data-id$=":out:glm/states/topk75"]').first()).toBeAttached();
  await capture(page, "glm52-index-groups");
  await page.getByLabel("具体模型").selectOption("glm-5.3-flash");
  await expand(page, "glm/moe");
  await expand(page, "glm/moe/cycles");
  await expect(node(page, "glm/moe/cycles")).toContainText("整组重复 10 次");
  await expect(node(page, "glm/moe/layer45")).toContainText("KDA");
  await capture(page, "glm53-hybrid-groups");
});

test("Kimi Linear 的尾组三层与 K3 的十二层块均保留实际层号", async ({ page }) => {
  await open(page, "kimi", "kimi-linear-48b-a3b");
  await expand(page, "kimi/moe");
  await expand(page, "kimi/moe/cycles");
  await expect(node(page, "kimi/moe/cycles")).toContainText("整组重复 5 次");
  await expect(node(page, "kimi/moe/tailKda")).toContainText("第 25–26 层");
  await expect(node(page, "kimi/moe/layer27")).toContainText("NoPE MLA");
  await capture(page, "kimi-linear-tail");
  await page.getByLabel("具体模型").selectOption("kimi-k3.1-pro");
  await expand(page, "kimi/moe");
  await expand(page, "kimi/moe/blocks");
  await expect(node(page, "kimi/moe/blocks")).toContainText("整组重复 6 次");
  await expand(page, "kimi/moe/blocks/inner");
  await node(page, "kimi/moe/blocks/inner").locator(":scope > .tensor-repeat-guide select").selectOption("21");
  await expand(page, "kimi/moe/layer24");
  await node(page, "kimi/moe/blocks").locator(":scope > .tensor-repeat-guide select").selectOption("73");
  await expect(node(page, "kimi/moe/layer84")).toHaveAttribute("data-expanded", "true");
  await expect(node(page, "kimi/moe/layer84")).toContainText("Gated MLA + DSA");
  await expect(page.locator('.react-flow__edge[data-id$=":out:kimi/states/bank85"]').first()).toBeAttached();
  await capture(page, "kimi-k3-nested-blocks");
  await node(page, "kimi/moe").locator(":scope > .tensor-layer-guide select").selectOption("93");
  await expect(node(page, "kimi/moe/layer93")).toContainText("Gated MLA + DSA");
  await capture(page, "kimi-k3-last-layer");
  await page.getByRole("tab", { name: "推理", exact: true }).click();
  await page.getByRole("button", { name: "定位缓存交接", exact: true }).click();
  await expect(node(page, "kimi/dense/layer1/attention")).toHaveAttribute("data-expanded", "true");
  await expect(node(page, "kimi/dense/layer1/attention/stateNext")).toBeAttached();
});
