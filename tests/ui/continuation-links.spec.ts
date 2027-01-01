import { test, expect, type Page } from "@playwright/test";

const node = (page: Page, id: string) => page.locator(`[data-tensor-node="${id}"]`);
async function open(page: Page, family: string, model: string) {
  await page.goto("/");
  await page.getByRole("button", { name: /^模型架构/ }).click();
  await page.getByLabel("模型家族", { exact: true }).selectOption(family);
  await page.getByLabel("具体模型", { exact: true }).selectOption(model);
}
async function expand(page: Page, id: string) {
  const title = await node(page, id).locator(":scope > .tensor-card-header strong").textContent();
  await page.getByRole("button", { name: "展开目录 " + title, exact: true }).click();
  await expect(node(page, id)).toHaveAttribute("data-expanded", "true");
}
async function connected(page: Page, source: string, target: string) {
  const edge = page.locator(`.react-flow__edge[data-id^="${source}>${target}:"]`).first();
  await expect(edge).toBeAttached();
  const path = edge.locator(".react-flow__edge-path");
  await expect(path).toHaveAttribute("d", /^M/);
  await expect(path).not.toHaveAttribute("d", /NaN|undefined/);
}

test("DeepSeek 角色掩码在收起与逐层展开时均连接真实消费者", async ({ page }) => {
  await open(page, "deepseek", "deepseek-v4.1-flash");
  await connected(page, "ds/imageMask", "ds/encoder");
  await connected(page, "ds/imageMask", "ds/decoder");
  await expand(page, "ds/encoder");
  await connected(page, "ds/imageMask", "ds/encoder/layer2");
  await expand(page, "ds/encoder/layer2");
  await connected(page, "ds/imageMask", "ds/encoder/layer2/engram");
  await connected(page, "ds/imageMask", "ds/encoder/layer2/ffn");
  await expand(page, "ds/encoder/layer2/ffn");
  await connected(page, "ds/imageMask", "ds/encoder/layer2/ffn/moe");
  await expand(page, "ds/encoder/layer2/ffn/moe");
  await connected(page, "ds/imageMask", "ds/encoder/layer2/ffn/moe/@router");
  await expect(page.locator(".katex-error")).toHaveCount(0);
  await page.screenshot({ path: "output/dependency-links-0.1.47/image-mask-consumers.png" });
});

test("共享 KV 展开后由实际结果节点接往解码器，终点明确标记", async ({ page }) => {
  await open(page, "deepseek", "deepseek-v4.1-flash");
  await expand(page, "ds/bridge");
  await connected(page, "ds/bridge/out", "ds/decoder");
  await connected(page, "ds/bridge/indexKOut", "ds/decoder");
  await expand(page, "ds/head");
  await expect(node(page, "ds/head/out").locator(".tensor-kind")).toHaveText("模型输出");
  await expect(node(page, "ds/head/out").locator(".react-flow__handle.source")).toHaveCount(0);
  await page.screenshot({ path: "output/dependency-links-0.1.47/shared-kv-producer.png" });
  await page.getByLabel("具体模型", { exact: true }).selectOption("deepseek-v3.2");
  await expand(page, "r1/dense");
  await expand(page, "r1/dense/layer1");
  await expand(page, "r1/dense/layer1/mla");
  await expand(page, "r1/dense/layer1/mla/indexer");
  await connected(page, "r1/dense/layer1/mla/indexer/x", "r1/dense/layer1/mla/indexer/k");
  await expand(page, "r1/dense/layer1/mla/@cache");
  await expect(node(page, "r1/dense/layer1/mla/@cache/CNext").locator(".tensor-kind")).toHaveText("下一步状态");
  await expect(page.locator(".katex-error")).toHaveCount(0);
});
