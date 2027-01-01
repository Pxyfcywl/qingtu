import type { ArchitectureDocument } from "../model";
import type { Dimensions } from "../computation/types";
import type { Axis, TensorModel } from "../explorer/graph-types";
import type { ModelBuildOptions } from "./glm";
import { Recipe, axis, finishRecipe, type Terminal } from "../mechanisms/recipe";
import { qwenTensor as tensor } from "../mechanisms/qwen-ops";
import { vlaAxes, vlaStack } from "../mechanisms/vla-transformer";
import { vlaProfile, type VlaProfile } from "./vla-config";

export function buildVlaModel(doc: ArchitectureDocument, dims: Dimensions, options: ModelBuildOptions): TensorModel {
  const c = vlaProfile(doc)!, pi = c.family === "pi", ar = c.method === "tokens" || c.method === "fast";
  const d = { ...dims, D: c.hidden, P: 0 }, step = options.vlaStep ?? 0;
  const model: TensorModel = { items: new Map(), links: [], roots: [], notes: [`${c.name} · VLA · ${c.availability}`, c.scope] };
  const r = new Recipe(model, d, doc.nodes.find(n => n.data.kind === c.id)!, options.requested ?? new Set());
  const batch = [axis("b", d.B, "批次")], actions = [
    ...batch, axis("h", c.horizon, "动作块时间步"), axis("a", c.actionDim, "动作通道"),
  ];
  const add = (id: string, parent: string | undefined, title: string, name: string, math: string[], sources: string[], axes: Axis[] = [], note?: string, shape?: string) => {
    const result = tensor(r, id, parent, title, name, math, axes, sources, note);
    if (shape) model.items.get(result)!.symbolicShape = shape;
    return result;
  };
  const cameras = add("vla/cameras", undefined, c.memory ? "当前与历史相机观察" : "相机图像输入", "images",
    [`I^{(${step})}\\in\\mathbb R^{B\\times C\\times F\\times3\\times${c.imageSize}\\times${c.imageSize}}`], [], [
      ...batch, axis("c", c.cameras, "本例相机数"), axis("f", c.memory ? 6 : 1, "历史帧"), axis("rgb", 3, "RGB"),
      axis("y", c.imageSize, "图像高度"), axis("x", c.imageSize, "图像宽度"),
    ], c.memory ? "每路最多六帧，历史按 1 秒间隔取样，论文支持最多四路相机，本例三路。" : `${c.cameras} 路相机为本图的运行时配置，各路视觉编码器共享参数。`);
  const task = add("vla/task", undefined, "语言任务指令", "instruction", ["\\ell=\\operatorname{Tokenize}(\\text{任务指令})"], [], [...batch, axis("t", d.T, "文本 token")]);
  const embeddingTable = add("vla/embeddingTable", undefined, "共享语言词嵌入表", "W_embed", ["W_E\\in\\mathbb R^{V\\times d}"], [], [], "语言、状态文本与其他文本条件使用同一词嵌入表。", "[V,d]");
  const visionParameters = add("vla/visionParameters", undefined, "共享视觉编码器与连接器参数", "theta_vision", ["\\theta_V"], [], [], c.fusedVision ? "DINOv2 与 SigLIP 各自拥有参数，每个骨干的参数在不同相机间复用。" : "视觉参数在不同相机与视觉上下文间复用。", "\\{\\theta_V\\}");
  model.items.get(visionParameters)!.role = "权重";
  const text = r.group("vla/text", undefined, "语言嵌入", [], "使用 VLM 自身的词嵌入表", input => {
    return add("vla/text/lookup", "vla/text", "读取语言 token 的嵌入", "E_lang", ["E_{lang}=W_E[\\ell]"], [input, embeddingTable], vlaAxes(r, d.T, c.hidden));
  }, [embeddingTable]);
  r.link(task, text.entry);
  const state = c.stateDim ? add("vla/state", undefined, c.memory ? "当前与历史本体状态" : "机器人本体状态", "q_robot",
    [`q^{(${step})}\\in\\mathbb R^{B\\times${c.stateDim}}`], [], [...batch, axis("a", c.stateDim, "状态通道")],
    c.memory ? "每个历史状态通过连续线性投影成为一个 token，与对应历史帧的有效掩码一致。" : pi ? c.gemma3 ? "14 维为本例双臂运行时状态。" : "openpi 默认补齐到 32 维，实际机器人适配器决定有效通道。" : "包含机械臂与夹爪的本体观测，按任务数据的统计量归一化。") : undefined;
  const vision = visionFrontend(r, c, cameras, visionParameters, c.film ? text.exit : undefined, options.layers ?? {});
  let contextText = text.exit;
  if (c.hierarchy) {
    const subtask = add("vla/subtask", undefined, "高层子任务上下文", "subtask",
      ["\\hat\\ell=\\pi_{high}(o,\\ell)\\quad\\text{或人工提供}"], [task, cameras, ...(state ? [state] : [])], [],
      c.id === "pi05" ? "π₀.₅ 论文描述先生成高层子任务再预测低层动作。公开 openpi 推理仅提供连续动作头，此处将子任务作为已提供的前缀条件。" : "论文中的高层策略另一次调用 VLM 或由人工提供，子任务文本随后进入低层 VLA。", "[B,N_{subtask}]");
    contextText = add("vla/taskContext", undefined, "合并任务与子任务语言上下文", "E_context", ["E_C=[E_{lang};W_E[\\hat\\ell]]"], [text.exit, subtask, embeddingTable], [], undefined, "[B,N_C,d]");
  }
  if (c.gemma3) {
    const metadata = add("vla/metadata", undefined, "策略执行元数据", "metadata", ["m=(\\text{速度、质量、策略条件})"], [], [], "通过文本条件指定执行方式。π₀.₇ 还使用控制模式等上下文。", "[B,N_m]");
    contextText = add("vla/contextMetadata", undefined, "元数据写入语言上下文", "E_meta", ["E'_C=[E_C;W_E[\\operatorname{Tokenize}(m)]]"], [contextText, metadata, embeddingTable], [], undefined, "[B,N'_C,d]");
  }
  if (c.recap) {
    const indicator = add("vla/advantage", undefined, "推理时的优势条件", "I_adv", ["I=1,\\quad\\text{Advantage: positive}"], [], [],
      "RECAP 用独立价值函数在训练时产生优势标签。推理时使用正优势条件，可配合条件／无条件引导。", "[B,1]");
    contextText = add("vla/contextAdvantage", undefined, "优势 token 接入动作条件", "E_adv", ["E''_C=[E'_C;W_E[\\operatorname{Tokenize}(I)]]"], [contextText, indicator, embeddingTable], [], undefined, "[B,N''_C,d]");
  }
  let stateEmbedding: string | undefined;
  if (state && (c.adaptive || c.method === "fast" || c.method === "regression")) {
    const discrete = pi && !c.memory;
    const stateParameters = discrete ? embeddingTable : add("vla/stateParameters", undefined, "本体状态投影参数", "W_state", ["W_q,b_q"], [], [], undefined, "\\{W_q,b_q\\}");
    model.items.get(stateParameters)!.role = "权重";
    stateEmbedding = add("vla/stateEmbedding", undefined, discrete ? "状态离散化并编码为文本 token" : c.memory ? "历史状态逐帧线性投影" : "本体状态两层 MLP 投影", "E_state", [
      discrete ? "E_q=W_E[\\operatorname{Tokenize}(\\operatorname{Bin}_{256}(q))]"
        : c.memory ? "E_{q,\\tau}=q_\\tau W_q+b_q" : "E_q=\\operatorname{GELU}(qW_1+b_1)W_2+b_2",
    ], [state, stateParameters], [], undefined, "[B,N_q,d]");
  }
  let prefixVisual = vision.exit;
  if (c.memory) {
    const goals = add("vla/subgoalImages", undefined, "子目标图像上下文", "goal_images", ["g^\\star\\sim p_\\psi(g\\mid o,\\hat\\ell,m)"], [cameras, contextText], [],
      "可由基于 BAGEL 的独立世界模型生成，最多三路子目标图像。世界模型属于上下文提供方。", "[B,C_g,448,448,3]");
    const encodedGoals = add("vla/goalEncoding", undefined, "同一视觉编码器处理子目标图像", "E_goal", ["E_g=E_{vision}(g^\\star)"], [goals, visionParameters], [], "与观察图像使用同一组视觉参数，观察块与目标块采用论文附录 B 的分块可见性。", "[B,N_g,d]");
    prefixVisual = add("vla/visionContext", undefined, "观察记忆与子目标视觉上下文", "E_visualContext", ["E_V=[E_{obs};E_g]"], [prefixVisual, encodedGoals], [], undefined, "[B,N_V,d]");
  }
  let prefix = add("vla/prefix", undefined, "组合视觉、语言与状态前缀", "prefix", [stateEmbedding ? "E_{prefix}=\\operatorname{Assemble}_{model}(E_V,E_C,E_q)" : "E_{prefix}=\\operatorname{Assemble}_{model}(E_V,E_C)"],
    [prefixVisual, contextText, ...(stateEmbedding ? [stateEmbedding] : [])], [],
    c.id === "pi0" ? "π₀ 的连续状态位于动作专家后缀，前缀由图像与语言组成。" : "按模型规定的位置组装 BOS、视觉、状态与语言。OpenVLA 将视觉及本体 token 插在 BOS 后、其余语言前。π 的离散状态随文本模板编码。", "[B,N_{prefix},d]");
  if (c.method === "regression") {
    const slots = add("vla/actionQueries", undefined, "清零动作查询与停止 token", "action_queries",
      ["E_a=0,\\quad K=H\\cdot d_a", "E_{stop}=W_E[2]"], [embeddingTable], [],
      "OFT 用编号 1 添加占位查询，进入回归前向前将动作位置嵌入清零。序列末端保留停止 token。", "[B,H d_a+1,d]");
    prefix = add("vla/parallelInput", undefined, "组装 OFT 并行前向序列", "X_parallel", ["X=[E_{prefix};E_a;E_{stop}]"], [prefix, slots], [],
      "全部动作查询随图像、语言和本体状态在同一次 Transformer 前向中计算。", "[B,N_{prefix}+H d_a+1,d]");
  }
  const textWeights = ar ? add("vla/textWeights", undefined, "前填充与解码共享的骨干参数", "theta_VLM", ["\\theta_{prefill}=\\theta_{decode}"], [embeddingTable], [], "每一层有独立权重，前填充和每个解码步复用同一组参数。", "\\{\\theta_l\\}_{l=1}^{L}") : undefined;
  const backbone = backbonePrefill(r, c, prefix, textWeights, options.layers ?? {});
  let normalized: string;
  if (c.method === "flow") normalized = flowActions(r, c, backbone.exit, state, actions, options.layers ?? {});
  else if (ar) normalized = tokenActions(r, c, backbone.exit, textWeights!, actions, options.layers ?? {});
  else normalized = regressionActions(r, c, backbone.exit, actions);
  const statistics = add("vla/actionStats", undefined, "机器人动作归一化统计量", "action_statistics", ["s_{robot}=(\\mu,\\sigma,\\min,\\max,q_{01},q_{99},m)"], [], [], "使用对应 checkpoint 与机器人数据集的统计量及归一化掩码。", "\\{s_{robot}\\}");
  const output = add("vla/actions", undefined, "反归一化后的机器人动作块", "robot_actions", [
    pi ? "a=\\operatorname{RobotAdapter}(\\operatorname{Unnormalize}(\\hat a))" : c.film ? "a=\\tfrac12(\\hat a+1)(a_{max}-a_{min})+a_{min}" : "a=\\tfrac12(\\hat a+1)(q_{99}-q_{01})+q_{01}",
  ], [normalized, statistics], actions, pi ? c.gemma3 ? "本例展示 14 维双臂动作，具体输出通道与控制频率由机器人配置确定。" : "模型补齐宽度与实际控制宽度由机器人适配器衔接，反归一化使用对应任务统计量。" : "对归一化掩码选中的通道恢复尺度，夹爪等通道按对应机器人约定处理。");
  model.items.get(output)!.endpoint = "actions";
  const execution = add("vla/execute", undefined, "执行动作并获取下一轮观察", "observation_next", ["o_{k+1}=\\operatorname{Environment}(o_k,a_{k:k+H_{exec}})"], [output], [],
    "此节点表示机器人与环境交接。推理侧栏可切换下一轮观察，下一轮重新编码图像和状态。", "\\{I_{k+1},q_{k+1}\\}");
  model.items.get(execution)!.continuation = "下一轮观察";
  for (const item of model.items.values())
    if (!item.axes.length && !item.symbolicShape && !item.id.endsWith("/time"))
      item.symbolicShape = item.role === "权重" ? "\\{\\theta\\}" : "\\text{形状见公式}";
  return finishRecipe(model);
}

function visionFrontend(r: Recipe, c: VlaProfile, cameras: string, parameters: string, language: string | undefined, layers: Record<string, number>): Terminal {
  const pi = c.family === "pi";
  const result = r.group("vla/vision", undefined, c.memory ? "MEM · 视觉历史编码与时空压缩" : c.fusedVision ? "融合视觉编码 · DINOv2 + SigLIP" : "SigLIP · 视觉编码器", [],
    c.gemma3 ? "按公开论文的视觉前端粒度展开" : "各摄像头沿批次复用同一视觉参数，编码后恢复相机顺序", input => {
      const pixels = tensor(r, "vla/vision/normalize", "vla/vision", "按视觉骨干各自处理图像", "pixels_norm", ["X=\\operatorname{Normalize}(\\operatorname{Resize}(I))"], [], [input],
        c.fusedVision ? "DINOv2 与 SigLIP 分别使用各自的像素归一化，再按相同空间 patch 对齐。" : "按相应视觉处理器完成缩放与归一化。");
      if (c.gemma3) {
        const encoded = tensor(r, "vla/vision/encode", "vla/vision", "Gemma3 初始化的视觉编码器", "visual_features", ["Z=E_{vision}(I)"], [], [pixels, parameters], "约 400M 的 SigLIP 视觉编码器，输入分辨率 448×448。此处保留官方模型卡的模块粒度。");
        return tensor(r, "vla/vision/compress", "vla/vision", c.memory ? "MEM 空间与时间压缩" : "视觉特征映射至骨干通道", "E_visual", [c.memory ? "E_V=\\operatorname{MEM}_{space,time}(Z_{k-5:k})" : "E_V=P_{vision}(Z)"], [], [encoded], c.memory ? "历史帧压缩为与单帧相同数量的 token，输出长度不随历史帧数增长。" : "模型卡确认视觉 token 与文本及离散状态串接，连接器的未公开超参数使用符号表达。");
      }
      const encode = (key: string, width: number, count: number, total: number, intermediate: number) => {
        const parent = "vla/vision", id = parent + "/" + key;
        const axes = vlaAxes(r, c.cameras * (key === "dino" ? 261 : 256), width);
        const patches = tensor(r, id + "Patches", parent, key === "dino" ? "DINOv2 patch、位置与前缀 token" : "SigLIP patch 投影与位置嵌入", "patches_" + key,
          ["X_0=\\operatorname{PatchEmbed}_{14}(X)+E_{position}"], axes, [pixels]);
        const encoder = vlaStack(r, id, parent, `${key === "dino" ? "DINOv2" : "SigLIP"} · 第 1–${count} 层`, axes, count, layers[key] ?? 1, {
          width, intermediate, heads: 16, kvHeads: 16, headDim: width / 16, vision: true, film: language, weights: parameters, mask: "同一图像的 patch 双向可见，跨相机分别编码。",
        });
        r.model.items.get(id)!.note = pi ? "SigLIP So400m/14 全部 27 层，末端作归一化并映射到 PaliGemma 通道。" : `骨干配置共 ${total} 层。OpenVLA 官方实现读取倒数第二层，当前图展开至第 ${count} 层，移除视觉前缀 token 后保留 256 个 patch。`;
        r.link(patches, encoder.entry);
        return tensor(r, id + "Features", parent, pi ? "视觉末端归一化" : "抽取 patch 特征并去除视觉前缀 token", "patch_features_" + key,
          [pi ? "Z=\\operatorname{LayerNorm}(H_{27})" : `Z=\\operatorname{PatchTokens}(H_{${count}})`], vlaAxes(r, c.cameras * 256, width), [encoder.exit]);
      };
      const siglip = encode("siglip", 1152, pi ? 27 : 26, 27, 4304);
      let features = siglip;
      if (c.fusedVision) {
        const dino = encode("dino", 1024, 23, 24, 4096);
        features = tensor(r, "vla/vision/fuse", "vla/vision", "按相同 patch 拼接两种视觉特征", "Z_fused", ["Z=[Z_{DINOv2};Z_{SigLIP}]"], vlaAxes(r, c.cameras * 256, 2176), [dino, siglip]);
      }
      return tensor(r, "vla/vision/projector", "vla/vision", pi ? "PaliGemma 视觉线性投影" : c.fusedVision ? "三层 GELU MLP 视觉连接器" : "两层 GELU MLP 视觉连接器", "E_visual", pi ? ["E_V=ZW+b"] : c.fusedVision ? [
        "Z_1=\\operatorname{GELU}(ZW_1+b_1)", "Z_2=\\operatorname{GELU}(Z_1W_2+b_2)", "E_V=Z_2W_3+b_3",
      ] : ["Z_1=\\operatorname{GELU}(ZW_1+b_1)", "E_V=Z_1W_2+b_2"], vlaAxes(r, c.cameras * 256, c.hidden), [features, parameters], c.fusedVision ? "2176 → 8704 → 4096 → 4096，各图像的 token 按原相机顺序送入语言骨干。" : undefined);
    }, [parameters, ...(language ? [language] : [])]);
  r.link(cameras, result.entry);
  return result;
}

function backbonePrefill(r: Recipe, c: VlaProfile, prefix: string, weights: string | undefined, layers: Record<string, number>): Terminal {
  const result = r.group("vla/backbone", undefined, `${c.backbone} · ${c.method === "regression" ? "并行动作块前向" : "前缀前向"}`, [],
    c.gemma3 ? "公开模型卡粒度，输出前缀隐藏状态及逐层 KV" : c.method === "regression" ? `${c.layers} 层一次前向，并行输出动作查询隐藏状态` : `${c.layers} 层，隐藏状态与各层前缀 KV 一并交接`, input => {
      if (c.gemma3) return tensor(r, "vla/backbone/publicArchitecture", "vla/backbone", "公开 VLM 架构与分块注意力", "prefix_hidden_KV", ["(H_{prefix},C_{prefix})=\\operatorname{VLM}_{\\theta}(E_{prefix},M)"], [], [input],
        c.memory ? "观察块双向，子目标块双向且可读观察块，文本使用因果注意力。动作 token 在后续专家中双向可见。" : "视觉 token 双向可见，文本 token 因果可见，后续动作专家读取前缀对应层 K/V。Gemma3 4B 的 VLA 微调细节以官方公开模型卡为准。");
      const hiddenAxes: Axis[] = [axis("b", r.dims.B, "批次")];
      const stack = vlaStack(r, "vla/backbone/layers", "vla/backbone", `${c.layers} 层 · ${c.family === "pi" ? "Gemma" : "Llama"} 前缀编码`, hiddenAxes, c.layers, layers.layers ?? 1, {
        width: c.hidden, intermediate: c.family === "pi" ? 16384 : 11008, heads: c.family === "pi" ? 8 : 32,
        kvHeads: c.family === "pi" ? 1 : 32, headDim: c.family === "pi" ? 256 : 128,
        activation: c.family === "pi" ? "gelu" : "silu", weights, collectCache: c.method !== "regression",
        mask: c.family === "pi" ? "openpi 前缀内的有效视觉与语言 token 双向可见。" : c.method === "regression" ? "OFT 动作查询在一次前向中并行计算，可见性使用 OFT 修改后的注意力掩码。" : "原版 OpenVLA 的前缀采用因果注意力。",
      });
      const initial = c.method === "regression" ? input : tensor(r, "vla/backbone/initial", "vla/backbone", "初始化隐藏状态与 KV 收集器", "S_0", ["S_0=(E_{prefix},[])",], [], [input]);
      r.link(initial, stack.entry);
      return tensor(r, "vla/backbone/prefixResult", "vla/backbone", c.method === "regression" ? "并行序列末端归一化" : "前缀隐藏状态末端归一化并携带逐层 KV", "prefix_hidden_KV", [c.method === "regression" ? "H=\\operatorname{RMSNorm}(H_L)" : "S=(\\operatorname{RMSNorm}(H_L),C_{1:L})"], [], [stack.exit]);
    }, weights ? [weights] : []);
  r.link(prefix, result.entry);
  r.model.items.get(result.exit)!.name = c.method === "regression" ? "H_parallel" : "prefix_hidden_KV";
  r.model.items.get(result.exit)!.sideState = c.method !== "regression";
  return result;
}

function flowActions(r: Recipe, c: VlaProfile, prefixKV: string, state: string | undefined,
  actions: Axis[], layers: Record<string, number>): string {
  const steps = c.steps, current = Math.max(1, Math.min(steps, Math.floor(layers.flow ?? 1)));
  const noise = tensor(r, "vla/noise", undefined, "动作块初始高斯噪声", "x_noise", ["x_1\\sim\\mathcal N(0,I)"], actions, []);
  const parameters = tensor(r, "vla/actionParameters", undefined, "去噪各步复用动作专家参数", "theta_action", ["\\theta_A^{(1)}=\\cdots=\\theta_A^{(N)}"], [], [], "专家内部各层权重独立，各去噪步复用整组专家参数。");
  r.model.items.get(parameters)!.role = "权重";
  const pending = c.memory ? tensor(r, "vla/pendingActions", undefined, "上一轮已提交的待执行动作", "a_pending", ["a_{committed},\\quad m_{delay}"], actions, [], "RTC 用实际执行队列和延迟掩码衔接下一动作块。") : undefined;
  if (pending) r.model.items.get(pending)!.role = "历史输入";
  const dependencies = [prefixKV, parameters, ...(c.id === "pi0" && state ? [state] : []), ...(pending ? [pending] : [])];
  const flow = r.group("vla/flow", undefined, `Flow Matching · ${steps} 步动作去噪`, actions,
    "同一专家参数反复评估速度场，沿时间从噪声积分到动作", input => {
      const id = `vla/flow/layer${current}`;
      const iteration = r.group(id, "vla/flow", `第 ${current} 步 · 速度预测与 Euler 更新`, actions,
        `时间 t=${(steps - current + 1) / steps}，步长 −1/${steps}`, x => {
          const time = tensor(r, id + "/time", id, "当前流匹配时间与步长", "t_flow", [`t=1-\\frac{${current - 1}}{${steps}},\\quad\\Delta t=-\\frac1{${steps}}`], [], []);
          const timeEmbedding = tensor(r, id + "/timeEmbedding", id, c.adaptive ? "正弦时间编码与时间 MLP" : "正弦时间编码", "e_time", [c.adaptive ? "e_t=\\operatorname{MLP}(\\operatorname{SinCos}(t))" : "e_t=\\operatorname{SinCos}(t)"], [], [time, parameters]);
          let embedded = tensor(r, id + "/actionEmbedding", id, "带噪动作线性投影", "E_action", ["E_a=x_tW_{in}+b_{in}"], [], [x, parameters]);
          if (c.id === "pi0" && state) {
            const stateToken = tensor(r, id + "/stateToken", id, "连续状态投影为后缀 token", "E_q", ["E_q=\\operatorname{Normalize}(q)W_q+b_q"], [], [state, parameters]);
            embedded = tensor(r, id + "/timeAction", id, "π₀ 时间与动作融合后接入状态", "X_suffix", ["X_a=\\operatorname{MLP}([E_a;e_t])", "X_{suffix}=[E_q;X_a]"], [], [embedded, timeEmbedding, stateToken, parameters]);
          }
          if (pending) embedded = tensor(r, id + "/rtcCondition", id, "RTC · 待执行前缀作为动作条件", "X_rtc", ["X_{RTC}=\\operatorname{Condition}(E_a,a_{committed},m_{delay})"], [], [embedded, pending], "按 π₀.₇ 的实时动作块方式提供执行前缀及延迟条件。");
          const expertId = id + "/expert";
          const expert = r.group(expertId, id, c.gemma3 ? "860M 动作专家 · 公开架构粒度" : "300M 动作专家 · 18 层", [],
            "动作 Query 读取同层前缀 K/V，动作块内部双向可见", suffix => {
              if (c.gemma3) return tensor(r, expertId + "/publicArchitecture", expertId, "adaRMSNorm 与逐层前缀条件注意力", "H_action", [
                "H_A=\\operatorname{Expert}_{860M}(X_A,C_{prefix},e_t)",
                "N=(1+s(e_t))\\odot\\operatorname{RMSNorm}(X)+b(e_t)",
              ], [], [suffix, prefixKV, timeEmbedding, parameters], "与 VLM 骨干层数对齐。具体隐藏宽度、头数与参数张量未公开，使用符号表示。");
              const stack = vlaStack(r, expertId + "/expertLayers", expertId, "18 层动作专家 Transformer", vlaAxes(r, c.horizon + (c.id === "pi0" ? 1 : 0), c.expertWidth), 18, layers.expertLayers ?? 1, {
                width: c.expertWidth, intermediate: 4096, heads: 8, kvHeads: 1, headDim: 256, cache: prefixKV,
                time: c.adaptive ? timeEmbedding : undefined, weights: parameters, activation: "gelu",
                mask: c.id === "pi0" ? "状态 token 可读前缀，动作 token 可读前缀、状态及完整动作块，状态不能读取动作。" : "动作块内双向可见，并读取每层的前缀 KV。前缀不读取动作。",
              });
              r.link(suffix, stack.entry);
              return tensor(r, expertId + "/finalNorm", expertId, c.adaptive ? "动作末端 adaRMSNorm" : "动作末端 RMSNorm", "H_action", [c.adaptive ? "H_A=\\operatorname{adaRMSNorm}(H_L,e_t)" : "H_A=\\operatorname{RMSNorm}(H_L)"], [], [stack.exit, ...(c.adaptive ? [timeEmbedding] : []), parameters]);
            }, [prefixKV, parameters, ...(c.adaptive ? [timeEmbedding] : [])]);
          r.link(embedded, expert.entry);
          const velocity = tensor(r, id + "/velocity", id, "动作通道速度场投影", "v_theta", ["v_\\theta=H_A[:,-H:]W_{out}+b_{out}"], actions, [expert.exit, parameters]);
          return tensor(r, id + "/update", id, "Euler 积分更新动作块", "x_next", ["x_{t+\\Delta t}=x_t+\\Delta t\\,v_\\theta(x_t,t,C)"], actions, [x, velocity, time]);
        }, dependencies);
      r.link(input, iteration.entry);
      return iteration.exit;
    }, dependencies);
  r.link(noise, flow.entry);
  r.model.items.get("vla/flow")!.repeat = {
    start: 1, end: steps, iteration: current, bodyId: `vla/flow/layer${current}`, leftLoop: true, unit: "step", label: "去噪",
    initial: "x_1", current: "x_t", next: "x_{t+\\Delta t}", result: "x_0",
    footnote: "去噪各步共享同一动作专家参数", note: "当前画出一步，后续沿左侧回接，最后一步向下交出动作块。",
  };
  r.model.items.get(flow.entry)!.math = [current === 1 ? "x_1\\sim\\mathcal N(0,I)" : "x_t=\\operatorname{Euler}^{(j-1)}(x_1)"];
  r.model.items.get(flow.entry)!.phase = current === 1 ? "initial" : "iteration";
  r.model.items.get(flow.exit)!.phase = "result";
  r.model.items.get(flow.exit)!.title = "动作去噪完成";
  r.model.items.get(flow.exit)!.name = "a_normalized";
  if (!pending) return flow.exit;
  return tensor(r, "vla/rtcHandoff", undefined, "RTC · 衔接已提交前缀与新动作后缀", "a_rtc", ["\\hat a=\\operatorname{RTC}(a_{committed},x_0,m_{delay})"], actions, [flow.exit, pending], "执行队列已提交的动作与新生成动作按实际延迟衔接，随后进入控制器。");
}

function tokenActions(r: Recipe, c: VlaProfile, prefixKV: string, weights: string,
  actions: Axis[], layers: Record<string, number>): string {
  const fast = c.method === "fast", limit = c.steps, current = Math.max(2, Math.min(limit, Math.floor(layers.decode ?? 2)));
  const first = r.group("vla/firstToken", undefined, "首个动作 token · 使用前缀末态", [], "前填充末态直接预测首个 token", input => {
    const logits = tensor(r, "vla/firstToken/logits", "vla/firstToken", "前缀末态经过词表头", "logits_first", [fast ? "L_1=H_{prefix,last}W_E^\\top" : "L_1=H_{prefix,last}W_{LM}"], [], [input, weights]);
    const token = tensor(r, "vla/firstToken/token", "vla/firstToken", "选择首个动作 token", "z_1", ["z_1=\\operatorname{Select}(L_1)"], [], [logits]);
    return tensor(r, "vla/firstToken/state", "vla/firstToken", "首个 token 与前缀缓存交给后续解码", "S_1", ["S_1=(z_1,C_{prefix},[z_1])"], [], [token, input]);
  }, [weights]);
  r.link(prefixKV, first.entry);
  const result = r.group("vla/decode", undefined, fast ? "FAST · 后续动作 token 解码" : "后续动作 token · 第 2–7 维", [],
    fast ? "遇结束标记退出，最多 256 个 token" : "七个动作维度依次解码，共七个动作 token", input => {
      const id = `vla/decode/layer${current}`;
      const iteration = r.group(id, "vla/decode", `第 ${current} 个动作 token`, [], "读取前缀与已有 token 的逐层缓存，复用同一语言骨干", carry => {
        const embedded = tensor(r, id + "/embed", id, "读取上一 token 并嵌入", "E_last", ["E=W_E[\\operatorname{lastToken}(S)]"], vlaAxes(r, 1, c.hidden), [carry, weights]);
        const stack = vlaStack(r, id + "/decodeLayers", id, `${c.layers} 层 · 共享骨干逐 token 前向`, vlaAxes(r, 1, c.hidden), c.layers, layers.decodeLayers ?? 1, {
          width: c.hidden, intermediate: fast ? 16384 : 11008, heads: fast ? 8 : 32, kvHeads: fast ? 1 : 32,
          headDim: fast ? 256 : 128, activation: fast ? "gelu" : "silu", weights, cache: carry, collectCache: true,
          mask: "当前 token 可读前缀与所有已生成 token，当前 K/V 追加到本轮解码缓存。",
        });
        const initial = tensor(r, id + "/initial", id, "初始化本 token 的新增 KV 收集器", "S_{token,0}", ["S_{token,0}=(E_{last},[])"], [], [embedded]);
        r.link(initial, stack.entry);
        const norm = tensor(r, id + "/finalNorm", id, "解码隐藏状态末端 RMSNorm", "H_decode", ["H=\\operatorname{RMSNorm}(\\operatorname{hidden}(S_L))"], vlaAxes(r, 1, c.hidden), [stack.exit, weights]);
        const logits = tensor(r, id + "/logits", id, "共享骨干的词表预测头", "logits", [fast ? "L=HW_E^\\top" : "L=HW_{LM}"], [], [norm, weights]);
        const selected = tensor(r, id + "/token", id, "选择下一个动作 token", "z_next", ["z_j=\\operatorname{Select}(L_j)"], [], [logits], fast ? "FAST token 从 PaliGemma 词表末端映射回动作词表，结束标记不属于动作数据。" : "预测词表尾部对应的离散动作编号。");
        return tensor(r, id + "/carry", id, "追加 token 与本层新增 K/V", "decode_next", ["S_j=(z_j,\\operatorname{AppendKV}(C_{j-1},\\Delta C_j),[z_{1:j-1};z_j])"], [], [carry, selected, stack.exit]);
      }, [weights]);
      r.link(input, iteration.entry);
      return iteration.exit;
    }, [weights]);
  r.link(first.exit, result.entry);
  r.model.items.get("vla/decode")!.repeat = {
    start: 2, end: limit, iteration: current, bodyId: `vla/decode/layer${current}`, leftLoop: true,
    unit: "token", label: "动作生成", bounded: fast,
    initial: "S_1", current: "S_{j-1}", next: "S_j", result: fast ? "S_M" : "S_7",
    footnote: "各 token 复用骨干参数与本轮缓存", note: fast ? "M≤256，遇 EOS 提前退出。生成 token 数由动作内容决定。" : "首个 token 已由前缀末态给出，本循环生成第 2–7 个动作 token。",
  };
  r.model.items.get(result.exit)!.name = "action_tokens";
  const decoder = r.group("vla/actionDecoder", undefined, fast ? "FAST · 动作 token 解码与逆 DCT" : "离散动作 bin 解码", actions,
    fast ? "BPE 展开、系数反量化、逆 DCT，再恢复动作块" : "将动作 token 转为对应离散区间的中心值", input => {
      if (fast) {
        const ids = tensor(r, "vla/actionDecoder/ids", "vla/actionDecoder", "词表反映射与 BPE 解压", "coefficients_int", ["c_{int}=\\operatorname{BPE}^{-1}(\\operatorname{ActionVocab}(z_{1:M}))"], [], [input]);
        const coefficients = tensor(r, "vla/actionDecoder/coefficients", "vla/actionDecoder", "恢复量化 DCT 系数", "coefficients", ["c=\\operatorname{Dequantize}(c_{int})"], [], [ids]);
        return tensor(r, "vla/actionDecoder/idct", "vla/actionDecoder", "沿动作时间轴逆 DCT", "a_normalized", ["\\hat a=\\operatorname{IDCT}_{time}(c)"], actions, [coefficients]);
      }
      return tensor(r, "vla/actionDecoder/binCenters", "vla/actionDecoder", "动作编号映射到离散区间中心", "a_normalized", ["k=\\operatorname{clip}(V-z-1)", "\\hat a=\\operatorname{binCenter}[k]"], actions, [input], "官方实现以 linspace(-1,1,256) 的相邻边界均值形成中心表，并按表长裁剪编号。");
    });
  r.link(result.exit, decoder.entry);
  return decoder.exit;
}

function regressionActions(r: Recipe, c: VlaProfile, encoded: string, actions: Axis[]): string {
  const queries = tensor(r, "vla/actionHidden", undefined, "取并行动作查询的最终隐藏状态", "H_queries", ["X=H_{all}[\\mathcal I_{action}]"], [], [encoded]);
  const head = r.group("vla/actionHead", undefined, "L1 回归动作头 · MLP ResNet", actions,
    `${c.horizon} 个时间步，每步合并 ${c.actionDim} 个查询的隐藏状态，再回归连续动作`, input => {
      const weights = tensor(r, "vla/actionHead/weights", "vla/actionHead", "动作头独立参数", "W_actionHead", ["W_{in},W_{res,1},W_{res,2},W_{out},\\gamma,\\beta"], [], []);
      r.model.items.get(weights)!.role = "权重";
      const packed = tensor(r, "vla/actionHead/reshape", "vla/actionHead", "按动作时间步拼接查询通道", "X_packed", [`[B,${c.horizon * c.actionDim},4096]\\to[B,${c.horizon},${c.actionDim * 4096}]`], [], [input]);
      let hidden = tensor(r, "vla/actionHead/inputProjection", "vla/actionHead", "LayerNorm、线性投影与 ReLU", "H_head", ["H=\\operatorname{ReLU}(\\operatorname{LN}(X)W_{in}+b)"], vlaAxes(r, c.horizon, 4096), [packed, weights]);
      for (const index of [1, 2]) hidden = tensor(r, `vla/actionHead/residual${index}`, "vla/actionHead", `第 ${index} 个 MLP 残差块`, "H_head_" + index,
        ["H'=H+\\operatorname{ReLU}(\\operatorname{LN}(H)W+b)"], vlaAxes(r, c.horizon, 4096), [hidden, weights]);
      return tensor(r, "vla/actionHead/regression", "vla/actionHead", "末端 LayerNorm 与连续动作投影", "a_normalized", ["\\hat a=\\operatorname{LN}(H)W_{out}+b_{out}"], actions, [hidden, weights], "L1 是训练目标，推理直接输出连续动作值。");
    });
  r.link(queries, head.entry);
  return head.exit;
}
