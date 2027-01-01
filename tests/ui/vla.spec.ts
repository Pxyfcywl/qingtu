import { test, expect, type Page } from "@playwright/test";

const node = (page: Page, id: string) => page.locator(`[data-tensor-node="${id}"]`);
async function open(page: Page, family: string, model: string) {
  await page.goto("/");
  await page.getByRole("button", { name: /^模型架构/ }).click();
  await page.getByLabel("模型家族", { exact: true }).selectOption(family);
  await page.getByLabel("具体模型", { exact: true }).selectOption(model);
}
async function expand(page: Page, id: string) {
  const item = node(page, id);
  await item.locator(":scope > .tensor-card-header button").dispatchEvent("click");
  await expect(item).toHaveAttribute("data-expanded", "true");
}
async function audit(page: Page, name: string) {
  await expect(page.locator(".katex-error")).toHaveCount(0);
  expect(await page.locator(".tensor-card-formula").evaluateAll(elements => elements.filter(e => e.scrollWidth > e.clientWidth + 2).map(e => e.getAttribute("aria-label")))).toEqual([]);
  await page.getByRole("button", { name: "总览", exact: true }).click();
  await page.waitForTimeout(300);
  await page.screenshot({ path: `output/vla-0.1.48/${name}.png` });
}

test("十个 VLA 可从两个家族载入，动作块与重载状态正确", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", e => errors.push(e.message));
  await open(page, "pi", "pi0");
  await expect(page.getByLabel("具体模型").locator("option")).toHaveCount(7);
  for (const id of ["pi0", "pi0-fast", "pi05", "pi06", "pi06-star", "pi07"]) {
    await page.getByLabel("具体模型").selectOption(id);
    await expect(node(page, "vla/actions")).toContainText("动作时间步");
    await expect(node(page, "vla/cameras")).toHaveCount(1);
    await expect(page.locator('.react-flow__edge[data-id^="vla/actions>vla/execute:"]')).toBeAttached();
  }
  await page.getByLabel("模型家族", { exact: true }).selectOption("openvla");
  await expect(page.getByLabel("具体模型").locator("option")).toHaveCount(5);
  for (const id of ["openvla-v01-7b", "openvla-7b", "openvla-oft", "openvla-oft-plus"]) {
    await page.getByLabel("具体模型").selectOption(id);
    await expect(node(page, "vla/actions")).toHaveCount(1);
  }
  await expect(node(page, "vla/actions")).toContainText("25");
  await expect(node(page, "vla/actions")).toContainText("14");
  await page.reload();
  await page.getByRole("button", { name: /^模型架构/ }).click();
  await expect(page.getByLabel("具体模型")).toHaveValue("openvla-oft-plus");
  await audit(page, "openvla-oft-plus-overview");
  expect(errors).toEqual([]);
});

test("π₀ 去噪循环按步共享权重，切换后保持专家展开并可退出", async ({ page }) => {
  await open(page, "pi", "pi0");
  await expand(page, "vla/flow");
  await expand(page, "vla/flow/layer1");
  await expand(page, "vla/flow/layer1/expert");
  await expect(node(page, "vla/flow/layer1/stateToken")).toHaveCount(1);
  await page.getByLabel("循环查看 去噪 步").selectOption("10");
  await expect(node(page, "vla/flow/layer10/expert")).toHaveAttribute("data-expanded", "true");
  await expect(node(page, "vla/flow").locator(":scope > .tensor-repeat-arrow > path")).toHaveCount(0);
  await expect(node(page, "vla/flow")).toContainText("共享同一动作专家参数");
  await audit(page, "pi0-final-denoising-step");
  await page.getByLabel("具体模型").selectOption("pi05");
  await expand(page, "vla/flow");
  await expand(page, "vla/flow/layer1");
  await expand(page, "vla/flow/layer1/expert");
  await expand(page, "vla/flow/layer1/expert/expertLayers");
  await expand(page, "vla/flow/layer1/expert/expertLayers/layer1");
  await expect(node(page, "vla/flow/layer1/expert/expertLayers/layer1/norm1Modulation")).toHaveCount(1);
  await expect(node(page, "vla/stateEmbedding")).toContainText("离散化");
  await audit(page, "pi05-time-adarms");
});

test("FAST 首个 token、后续有界循环与逆 DCT 可深入计算页", async ({ page }) => {
  await open(page, "pi", "pi0-fast");
  await expect(node(page, "vla/firstToken")).toContainText("前缀末态");
  await expand(page, "vla/decode");
  await expect(node(page, "vla/decode")).toContainText("遇 EOS");
  await expand(page, "vla/decode/layer2");
  await page.getByLabel("循环查看 动作生成 token").selectOption("3");
  await expect(node(page, "vla/decode/layer3")).toHaveAttribute("data-expanded", "true");
  await expand(page, "vla/actionDecoder");
  await page.getByRole("button", { name: "沿动作时间轴逆 DCT", exact: true }).click();
  await page.getByRole("button", { name: "打开计算页 ↗", exact: true }).click();
  await expect(page.locator(".tensor-inspector h2")).toHaveText("沿动作时间轴逆 DCT");
  await page.getByRole("button", { name: "← 返回架构图", exact: true }).click();
  await audit(page, "pi0-fast-token-decoder");
});

test("OpenVLA 两代视觉特征抽取位置与 OFT+ FiLM 连线正确", async ({ page }) => {
  await open(page, "openvla", "openvla-7b");
  await expand(page, "vla/vision");
  await expect(node(page, "vla/vision/dino")).toContainText("1–23");
  await expect(node(page, "vla/vision/siglip")).toContainText("1–26");
  await expect(node(page, "vla/vision/fuse")).toHaveCount(1);
  await page.getByLabel("具体模型").selectOption("openvla-v01-7b");
  await expand(page, "vla/vision");
  await expect(node(page, "vla/vision/dino")).toHaveCount(0);
  await expect(node(page, "vla/vision/projector")).toContainText("两层");
  await page.getByLabel("具体模型").selectOption("openvla-oft-plus");
  await expand(page, "vla/vision");
  await expand(page, "vla/vision/siglip");
  await expand(page, "vla/vision/siglip/layer1");
  await expect(node(page, "vla/vision/siglip/layer1/film")).toContainText("语言条件");
  await expect(page.locator('.react-flow__edge[data-id^="vla/text>vla/vision/siglip/layer1/film:"]')).toBeAttached();
  await expect(node(page, "vla/actionQueries")).toContainText("清零");
  await expect(node(page, "vla/decode")).toHaveCount(0);
  await audit(page, "oft-plus-visual-film");
});

test("π₀.₇ 记忆与 RTC 具有去向，资料公开粒度明确且闭环可切换", async ({ page }) => {
  await open(page, "pi", "pi07");
  await expect(node(page, "vla/vision")).toContainText("MEM");
  await expect(node(page, "vla/subgoalImages")).toHaveCount(1);
  await expect(node(page, "vla/pendingActions")).toHaveCount(1);
  await page.getByRole("tab", { name: "视图", exact: true }).click();
  await expect(page.getByLabel("VLA 模型设置")).toContainText("公开论文／模型卡");
  await expect(page.getByLabel("VLA 模型设置")).toContainText("未公开");
  await page.getByRole("tab", { name: "推理", exact: true }).click();
  await page.getByRole("button", { name: "下一轮观察与动作", exact: true }).click();
  await expect(page.locator(".tensor-stage-footer")).toContainText("观察轮次=1");
  await expect(page.getByRole("button", { name: "查看下一步（输入 1 词）", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "定位动作生成", exact: true }).click();
  await expect(node(page, "vla/flow")).toHaveAttribute("data-expanded", "true");
  await page.getByRole("tab", { name: "结构", exact: true }).click();
  await expand(page, "vla/flow/layer1");
  await expect(node(page, "vla/flow/layer1/rtcCondition")).toHaveCount(1);
  await audit(page, "pi07-memory-rtc");
});

test("嵌套专家层计算页重开后恢复实际层号与展开路径", async ({ page }) => {
  await open(page, "pi", "pi05");
  for (const id of ["vla/flow", "vla/flow/layer1", "vla/flow/layer1/expert", "vla/flow/layer1/expert/expertLayers"])
    await expand(page, id);
  const group = node(page, "vla/flow/layer1/expert/expertLayers");
  await group.locator(":scope > .tensor-repeat-guide select").selectOption("18");
  await expand(page, "vla/flow/layer1/expert/expertLayers/layer18");
  await page.getByRole("button", { name: "沿 Key 位置 Softmax", exact: true }).first().click();
  await page.getByRole("button", { name: "打开计算页 ↗", exact: true }).click();
  await expect(page.locator(".tensor-inspector h2")).toHaveText("沿 Key 位置 Softmax");
  await page.getByRole("button", { name: "← 返回架构图", exact: true }).click();
  await expect(node(page, "vla/flow/layer1/expert/expertLayers/layer18")).toHaveAttribute("data-expanded", "true");
  await expect(page.locator(".katex-error")).toHaveCount(0);
});
