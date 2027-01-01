import { Recipe, axis, hiddenAxes, type Terminal } from "./recipe";
import { glmLinear } from "./glm-attention";

export function glmKda(
  r: Recipe,
  id: string,
  parent: string,
  config = { heads: 64, gateLowerBound: -5 as number | null, fullGate: false },
): Terminal {
  const H = config.heads,
    projection = H * 128,
    convChannels = projection * 3;
  const d = r.dims,
    hidden = hiddenAxes(d),
    bt = hidden.slice(0, 2),
    heads = [...bt, axis("h", H, "KDA 头"), axis("i", 128, "每头通道")];
  const stateAxes = [
    axis("b", d.B, "批次"),
    axis("h", H, "KDA 头"),
    axis("i", 128, "Key 通道"),
    axis("j", 128, "Value 通道"),
  ];
  return r.group(
    id,
    parent,
    "KDA · 通道遗忘与 Delta 状态更新",
    hidden,
    `${H} 头 × 128 · 4 词短卷积 · FP32 递归状态`,
    (input) => {
      const add = (
        key: string,
        title: string,
        name: string,
        math: string[],
        axes: ReturnType<typeof axis>[],
        sources: string[],
        note?: string,
      ) => {
        const node = r.tensor(id + "/" + key, id, {
          title,
          name,
          math,
          axes,
          note,
        });
        sources.forEach((source) => r.link(source, node));
        return node;
      };
      const projections = ["q", "k", "v"].map((key) =>
        glmLinear(
          r,
          id + "/" + key,
          id,
          `${key.toUpperCase()} 投影`,
          input,
          d.D,
          projection,
          [...bt, axis("i", projection, `${H}×128 通道`)],
        ),
      );
      const convPast = add(
        "convPast",
        "本层历史短卷积缓冲",
        "conv_state_past",
        ["C^{conv}_{past}"],
        [
          axis("b", d.B, "批次"),
          axis("i", convChannels, "Q/K/V 通道"),
          axis("u", 4, "卷积缓存槽位"),
        ],
        [],
        "P=0 时缓冲置零，后续生成步沿用同一层的历史。核宽 4，读取当前词和最多前三个词的原始投影。",
      );
      const convWeight = add(
        "convWeight",
        "逐通道短卷积权重",
        "W_conv",
        [`W_{conv}\\in\\mathbb R^{${convChannels}\\times4}`],
        [axis("i", convChannels, "Q/K/V 通道"), axis("u", 4, "卷积核")],
        [],
      );
      const conv = add(
        "conv",
        "因果深度卷积与 SiLU",
        "QKV_conv",
        [
          "U_{t,i}=\\operatorname{SiLU}(\\sum_{u=0}^3 W^{conv}_{i,u}Z_{t-3+u,i})",
        ],
        [...bt, axis("i", convChannels, "Q/K/V 通道")],
        [...projections, convPast, convWeight],
        "三个投影按通道拼接，逐通道卷积后重新拆成 Q、K、V。卷积缓冲保存原始投影，激活结果进入 KDA。",
      );
      add(
        "convNext",
        "本步短卷积缓冲交给下一步",
        "conv_state_next",
        [
          "C^{conv}_{next}=\\operatorname{tail}_4([C^{conv}_{past};Z_{current}])",
        ],
        [
          axis("b", d.B, "批次"),
          axis("i", convChannels, "Q/K/V 通道"),
          axis("u", 4, "卷积缓存槽位"),
        ],
        [...projections, convPast],
      );
      const qk = add(
        "qkNorm",
        "拆头与 Q/K 的 L2 归一化",
        "QK_unit",
        [
          "q_t\\leftarrow q_t/\\sqrt{\\sum_iq_{t,i}^2+10^{-6}}",
          "k_t\\leftarrow k_t/\\sqrt{\\sum_ik_{t,i}^2+10^{-6}}",
        ],
        heads,
        [conv],
      );
      const fLow = glmLinear(
        r,
        id + "/forgetDown",
        id,
        "遗忘门低秩降维",
        input,
        d.D,
        128,
        [...bt, axis("i", 128, "门控低秩")],
      );
      const fUp = glmLinear(
        r,
        id + "/forgetUp",
        id,
        "遗忘门升维",
        fLow,
        128,
        projection,
        heads,
      );
      const aLog = add(
        "forgetRate",
        "每头遗忘速率参数",
        "W_Alog",
        [`A_{log}\\in\\mathbb R^{${H}}`],
        [axis("h", H, "KDA 头")],
        [],
      );
      const dtBias = add(
        "forgetBias",
        "逐通道遗忘门偏置",
        "W_dtBias",
        [`b_{dt}\\in\\mathbb R^{${H}\\times128}`],
        [axis("h", H, "KDA 头"), axis("i", 128, "Key 通道")],
        [],
      );
      const forget = add(
        "forget",
        "逐 Key 通道的安全遗忘系数",
        "lambda_kda",
        [
          config.gateLowerBound === null
            ? "g=-e^{A_{log}}\\operatorname{softplus}(f+b_{dt})"
            : `g_{t,h,i}=${config.gateLowerBound}\\sigma(e^{A_{log,h}}(f_{t,h,i}+b_{dt,h,i}))`,
          "\\lambda_{t,h,i}=\\exp(g_{t,h,i})",
        ],
        heads,
        [fUp, aLog, dtBias],
        config.gateLowerBound === null
          ? "逐 Key 通道遗忘采用 Softplus 门，衰减系数在 0 到 1 之间。"
          : "每个头的每个 Key 通道有独立衰减，系数在 exp(−5) 到 1 之间。",
      );
      const betaRaw = glmLinear(
        r,
        id + "/betaRaw",
        id,
        "每头更新门投影",
        input,
        d.D,
        H,
        [...bt, axis("h", H, "KDA 头")],
      );
      const beta = add(
        "beta",
        "Sigmoid 更新门",
        "beta",
        ["\\beta_{t,h}=\\sigma((XW_\\beta)_{t,h})"],
        [...bt, axis("h", H, "KDA 头")],
        [betaRaw],
      );
      const past = add(
        "statePast",
        "本层上一步 FP32 递归状态",
        "S_past",
        [`S_{past}\\in\\mathbb R^{B\\times${H}\\times128\\times128}`],
        stateAxes,
        [],
        "P=0 时为零。每层独立，跨步保留固定大小状态。",
      );
      const decayed = add(
        "decay",
        "先按 Key 通道衰减状态",
        "S_decayed",
        ["\\widetilde S_{t,h,i,j}=\\lambda_{t,h,i}S_{t-1,h,i,j}"],
        stateAxes,
        [past, forget],
        "本步含多个 token 时按 t 从前向后重复更新，当前 token 读取前一个 token 的状态。",
      );
      const delta = add(
        "delta",
        "预测已有 Value 并计算增量",
        "delta",
        [
          "\\widehat v_{t,h,j}=\\sum_i k_{t,h,i}\\widetilde S_{t,h,i,j}",
          "\\Delta_{t,h,j}=\\beta_{t,h}(v_{t,h,j}-\\widehat v_{t,h,j})",
        ],
        heads,
        [decayed, qk, conv, beta],
      );
      const state = add(
        "stateNext",
        "外积更新状态并交给下一 token / 步",
        "S_next",
        ["S_{t,h,i,j}=\\widetilde S_{t,h,i,j}+k_{t,h,i}\\Delta_{t,h,j}"],
        stateAxes,
        [decayed, qk, delta],
      );
      const read = add(
        "read",
        "用 Query 读取更新后的状态",
        "O_kda",
        ["o_{t,h,j}=\\frac1{\\sqrt{128}}\\sum_iq_{t,h,i}S_{t,h,i,j}"],
        heads,
        [qk, state],
      );
      let gUp: string;
      if (config.fullGate)
        gUp = glmLinear(
          r,
          id + "/outputGateFull",
          id,
          "全秩输出门投影",
          input,
          d.D,
          projection,
          heads,
        );
      else {
        const gLow = glmLinear(
          r,
          id + "/outputGateDown",
          id,
          "输出门降维",
          input,
          d.D,
          128,
          [...bt, axis("i", 128, "门控低秩")],
        );
        gUp = glmLinear(
          r,
          id + "/outputGateUp",
          id,
          "输出门升维",
          gLow,
          128,
          projection,
          heads,
        );
      }
      const gamma = add(
        "normWeight",
        "逐头归一化增益权重",
        "W_gamma",
        ["\\gamma\\in\\mathbb R^{128}"],
        [axis("i", 128, "每头通道")],
        [],
        "本层各 KDA 头共用一组 128 通道的增益。",
      );
      const norm = add(
        "gatedNorm",
        "逐头 RMSNorm 与输出门",
        "O_gated",
        [
          "O'=\\gamma\\odot\\frac{O}{\\sqrt{\\operatorname{mean}_iO^2+10^{-5}}}\\odot\\sigma(G)",
        ],
        heads,
        [read, gUp, gamma],
      );
      return glmLinear(
        r,
        id + "/output",
        id,
        "合并各头并投影回隐藏宽度",
        norm,
        projection,
        d.D,
        hidden,
      );
    },
  );
}
