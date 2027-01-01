import { Recipe, axis, hiddenAxes, type Terminal } from "./recipe";
import { r1Config } from "../models/r1-config";
import type { MoeConfig } from "../models/deepseek-config";

export const r1Moe: MoeConfig = { ...r1Config, scoring: "sigmoid", limit: 0 };

export function expertTemplate(
  r: Recipe,
  id: string,
  parent: string,
  c: MoeConfig,
  packed: boolean,
  title = `${packed ? "同构专家模板" : "共享专家"} · ${c.situ ? "SiTU" : "SwiGLU"}`,
): Terminal {
  const D = r.dims.D,
    I = c.expertWidth;
  const owner = packed
    ? "e"
    : title.startsWith("稠密")
      ? "\\mathrm{dense}"
      : "\\mathrm{shared}";
  const shape = (width: number) =>
    packed ? `[N_e,${width}]` : `[${r.dims.B},${r.dims.T},${width}]`;
  const terminal = r.group(
    id,
    parent,
    title,
    [],
    `输入 ${D} → 中间 ${I} → 输出 ${D}；每层、每个专家的权重独立`,
    (input) => {
      const add = (
        key: string,
        title: string,
        math: string,
        symbolicShape: string,
        sources: string[],
        role?: string,
      ) => {
        const node = r.tensor(`${id}/${key}`, id, {
          title,
          name: key,
          axes:
            !packed && role !== "权重"
              ? hiddenAxes({ ...r.dims, D: symbolicShape === shape(I) ? I : D })
              : [],
          math: [math],
          role,
        });
        r.model.items.get(node)!.symbolicShape = symbolicShape;
        sources.forEach((source) => r.link(source, node));
        return node;
      };
      const wg = add(
        "Wg",
        "门控权重",
        `W_g^{(${owner})}\\in\\mathbb R^{${D}\\times${I}}`,
        `[${D},${I}]`,
        [],
        "权重",
      );
      const wu = add(
        "Wu",
        "上投影权重",
        `W_u^{(${owner})}\\in\\mathbb R^{${D}\\times${I}}`,
        `[${D},${I}]`,
        [],
        "权重",
      );
      const wd = add(
        "Wd",
        "下投影权重",
        `W_d^{(${owner})}\\in\\mathbb R^{${I}\\times${D}}`,
        `[${I},${D}]`,
        [],
        "权重",
      );
      let gate = add(
        "gate",
        "门控投影",
        `g_{n,j}=\\sum_{i=0}^{${D - 1}}X_{n,i}W^g_{i,j}`,
        shape(I),
        [input, wg],
      );
      let up = add(
        "up",
        "上投影",
        `u_{n,j}=\\sum_{i=0}^{${D - 1}}X_{n,i}W^u_{i,j}`,
        shape(I),
        [input, wu],
      );
      if (c.limit) {
        gate = add(
          "gateClamp",
          "门控上限裁剪",
          `\\widehat g=\\min(g,${c.limit})`,
          shape(I),
          [gate],
        );
        up = add(
          "upClamp",
          "上投影双侧裁剪",
          `\\widehat u=\\max(-${c.limit},\\min(u,${c.limit}))`,
          shape(I),
          [up],
        );
      }
      const silu = add(
        "silu",
        c.situ ? "SiTU 门控激活" : "SiLU",
        c.situ
          ? `s=${c.situ.beta}\\tanh(g/${c.situ.beta})\\sigma(g)`
          : c.limit
            ? "s=\\frac{\\widehat g}{1+\\exp(-\\widehat g)}"
            : "s=\\frac{g}{1+\\exp(-g)}",
        shape(I),
        [gate],
      );
      if (c.situ)
        up = add(
          "upBound",
          "上投影的平滑有界变换",
          `u'=${c.situ.linearBeta}\\tanh(u/${c.situ.linearBeta})`,
          shape(I),
          [up],
        );
      const mul = add(
        "mul",
        "门控相乘",
        c.situ
          ? "z=s\\odot u'"
          : c.limit
            ? "z=s\\odot\\widehat u"
            : "z=s\\odot u",
        shape(I),
        [silu, up],
      );
      return add(
        "result",
        "投影回隐藏通道",
        `Y_{n,i}=\\sum_{j=0}^{${I - 1}}z_{n,j}W^d_{j,i}`,
        shape(D),
        [mul, wd],
      );
    },
  );
  for (const key of [id, terminal.entry, terminal.exit]) {
    const item = r.model.items.get(key)!;
    if (!packed) r.axes(key, hiddenAxes(r.dims));
    item.symbolicShape = shape(D);
    item.note = packed
      ? "$e$ 表示任意一个路由专家，$N_e$ 是分发给它的 token 数。此模板用于全部同构专家，权重分别独立。"
      : "$n$ 代表批次与词位置组成的 token 索引。当前前馈分支处理全部 token。";
  }
  return terminal;
}

export function deepseekMoe(
  r: Recipe,
  id: string,
  parent: string,
  expertIndex = 0,
  c: MoeConfig = r1Moe,
  tokenIds?: string,
  imageMask?: string,
): Terminal {
  const d = r.dims,
    hidden = hiddenAxes(d);
  const expertD = c.latentWidth ?? d.D,
    sharedCount = c.sharedExperts ?? 1;
  const expertRecipe = new Recipe(
    r.model,
    { ...d, D: expertD },
    r.source,
    r.requested,
  );
  const scores = [...hidden.slice(0, 2), axis("e", c.experts, "专家编号")];
  const slots = [...hidden.slice(0, 2), axis("k", c.topK, "选中专家槽位")];
  const terminal = r.group(
    id,
    parent,
    `${c.name ?? "DeepSeekMoE"} · ${c.experts} 选 ${c.topK} + ${sharedCount} 共享`,
    hidden,
    c.hash
      ? "token 编号查表选择专家，亲和分数形成混合系数"
      : "修正分数用于选择，原始亲和分数用于混合",
    (input) => {
      let chosen = "",
        coefficients = "";
      r.region(id + "/@router", id, "路由评分、分组选择与混合系数", () => {
        const owner = id + "/@router";
        const add = (
          key: string,
          title: string,
          name: string,
          math: string,
          axes = scores,
          sources: string[] = [],
          role?: string,
        ) => {
          const node = r.tensor(owner + "/" + key, owner, {
            title,
            name,
            axes,
            math: [math],
            role,
          });
          sources.forEach((source) => r.link(source, node));
          return node;
        };
        const weight = add(
          "weight",
          "路由权重",
          "W_router",
          `W_r\\in\\mathbb R^{${d.D}\\times${c.experts}}`,
          [axis("i", d.D, "隐藏通道"), axis("e", c.experts, "专家")],
          [],
          "权重",
        );
        const logits = add(
          "logits",
          "每个 token 对每个专家打分",
          "g",
          `g_{b,t,e}=\\sum_{i=0}^{${d.D - 1}}X_{b,t,i}W^r_{i,e}`,
          scores,
          [input, weight],
        );
        const affinity = add(
          "affinity",
          c.scoring === "sigmoid"
            ? "Sigmoid 亲和分数"
            : "SqrtSoftplus 亲和分数",
          "s",
          c.scoring === "sigmoid"
            ? "s=\\frac1{1+\\exp(-g)}"
            : "s=\\sqrt{\\ln(1+\\exp(g))}",
          scores,
          [logits],
        );
        if (c.hash) {
          const table = add(
            "hashTable",
            "token 到专家的固定映射表",
            "tid2eid",
            `\\mathcal T\\in\\{0,\\ldots,${c.experts - 1}\\}^{129280\\times${c.topK}}`,
            [axis("v", 129280, "token 编号"), axis("k", c.topK, "专家槽位")],
            [],
            "参数",
          );
          chosen = add(
            "chosen",
            "按 token 编号选择 Hash 专家",
            "expert_ids",
            "e_{b,t,k}=\\mathcal T[I_{b,t},k]",
            slots,
            [table, ...(tokenIds ? [tokenIds] : [])],
            "选择",
          );
        } else {
          const bias = add(
            "bias",
            "专家选择修正偏置",
            "b_corr",
            c.multimodal
              ? "b_{b,t,e}=\\begin{cases}b^{VL}_e&m_{b,t}=1\\\\b^{text}_e&m_{b,t}=0\\end{cases}"
              : "b_e\\in\\mathbb R",
            c.multimodal ? scores : [axis("e", c.experts, "专家")],
            imageMask ? [imageMask] : [],
            "参数",
          );
          const selection = add(
            "selection",
            "用于选择的分数",
            "a",
            c.multimodal
              ? "a_{b,t,e}=s_{b,t,e}+b_{b,t,e}"
              : "a_{b,t,e}=s_{b,t,e}+b_e",
            scores,
            [affinity, bias],
          );
          let candidates = selection;
          if (c.groups > 1) {
            const width = c.experts / c.groups;
            const groups = add(
              "groups",
              "每组取最高两个分数相加",
              "G",
              `G_g=\\operatorname{Top2Sum}\\{a_e:${width}g\\le e<${width}(g+1)\\}`,
              [...hidden.slice(0, 2), axis("g", c.groups, "专家组")],
              [selection],
            );
            candidates = add(
              "kept",
              "保留分数最高的四个组",
              "groups_kept",
              `\\mathcal G=\\operatorname{Top${c.keptGroups}}(G)`,
              [...hidden.slice(0, 2), axis("g", c.keptGroups, "保留组")],
              [groups],
              "选择",
            );
          }
          chosen = add(
            "chosen",
            c.groups > 1
              ? "组内候选中选八个专家"
              : `全体专家中选择 ${c.topK} 个`,
            "expert_ids",
            c.groups > 1
              ? `\\mathcal E=\\operatorname{Top${c.topK}}\\{a_e:\\lfloor e/${c.experts / c.groups}\\rfloor\\in\\mathcal G\\}`
              : `\\mathcal E=\\operatorname{Top${c.topK}}(a)`,
            slots,
            [...new Set([selection, candidates])],
            "选择",
          );
        }
        coefficients = add(
          "coefficients",
          "用原始亲和分数得到混合系数",
          "w",
          `w_k=${c.routeScale}\\frac{s_{e_k}}{\\sum_{j=0}^{${c.topK - 1}}s_{e_j}${c.multimodal || c.normalizationEpsilon ? "+10^{-20}" : ""}}`,
          slots,
          [affinity, chosen],
        );
        r.model.items.get(coefficients)!.note =
          `混合系数总和约为 ${c.routeScale}。专家选择的修正偏置只参与选择。`;
      });
      const project = (
        key: string,
        title: string,
        source: string,
        rows: number,
        columns: number,
      ) => {
        const weight = r.tensor(id + "/" + key + "Weight", id, {
          title: title + "权重",
          name: "W_" + key,
          axes: [axis("i", rows, "输入通道"), axis("j", columns, "输出通道")],
          math: [`W\\in\\mathbb R^{${rows}\\times${columns}}`],
          role: "权重",
        });
        const out = r.tensor(id + "/" + key, id, {
          title,
          name: key,
          axes: hiddenAxes({ ...d, D: columns }),
          math: ["Y=XW"],
        });
        r.link(source, out);
        r.link(weight, out);
        return out;
      };
      const expertInput = c.latentWidth
        ? project("latentDown", "路由分支投影到专家潜空间", input, d.D, expertD)
        : input;
      const dispatch = r.tensor(id + "/dispatch", id, {
        title: "按专家编号分发并记录原词位置",
        name: "dispatch_map",
        axes: slots,
        math: ["\\mathcal M_e=\\{(b,t,k):e_k(b,t)=e\\}"],
        role: "分发",
        note: `每个专家收到 $[N_e,${expertD}]$，分发表保留批次、词位置与槽位。`,
      });
      r.link(expertInput, dispatch);
      r.link(chosen, dispatch);
      const bank = r.group(
        id + "/experts",
        id,
        `${c.experts} 个独立专家`,
        hidden,
        `同构专家共用一个展开模板 · 每 token 激活 ${c.topK} 个 · ${expertD} → ${c.expertWidth} → ${expertD}`,
        (bankInput) => {
          const e = Math.max(0, Math.min(c.experts - 1, expertIndex));
          const packed = r.tensor(`${id}/experts/pack${e}`, id + "/experts", {
            title: "按分发表收集任意专家的输入",
            name: "X_e",
            axes: [],
            math: ["X^{(e)}_{n,i}=X_{\\mathcal M_e[n].b,\\mathcal M_e[n].t,i}"],
            role: "取值",
          });
          r.model.items.get(packed)!.symbolicShape = `[N_e,${expertD}]`;
          r.link(bankInput, packed);
          r.link(expertInput, packed);
          const expert = expertTemplate(
            expertRecipe,
            `${id}/experts/e${e}`,
            id + "/experts",
            c,
            true,
          );
          r.link(packed, expert.entry);
          const result = r.tensor(id + "/experts/results", id + "/experts", {
            title: "按原位置放回全部选中专家结果",
            name: "E_selected",
            axes: [...slots, axis("i", expertD, "隐藏通道")],
            math: ["E_{b,t,k,i}=F_{e_k(b,t)}(X_{b,t,:})_i"],
            role: "汇合",
            note: `模板代表 ${c.experts} 个同构专家。汇合覆盖各 token 选中的全部 ${c.topK} 个专家，各自使用独立权重。`,
          });
          r.link(
            expert.exit,
            result,
            "conditional",
            "对全部选中专家分别执行模板",
          );
          r.link(bankInput, result);
          return result;
        },
        [expertInput],
      );
      r.link(dispatch, bank.entry);
      r.model.items.get(bank.entry)!.name = "dispatch_map";
      r.model.items.get(bank.entry)!.axes = slots;
      r.model.items.get(bank.entry)!.shape = `[${d.B}, ${d.T}, ${c.topK}]`;
      for (const key of [id + "/experts", bank.exit]) {
        const item = r.model.items.get(key)!;
        item.axes = [...slots, axis("i", expertD, "隐藏通道")];
        item.shape = `[${d.B}, ${d.T}, ${c.topK}, ${expertD}]`;
      }
      r.model.items.get(bank.exit)!.name = "E_selected";
      let routed = r.tensor(id + "/routed", id, {
        title: "对选中专家加权相加",
        name: "Y_routed",
        axes: hiddenAxes({ ...d, D: expertD }),
        math: [`Y^r_{b,t,i}=\\sum_{k=0}^{${c.topK - 1}}w_{b,t,k}E_{b,t,k,i}`],
      });
      r.link(bank.exit, routed);
      r.link(coefficients, routed);
      if (c.latentWidth) {
        const norm = expertRecipe.calculation(
          id + "/latentNorm",
          id,
          "专家混合后潜空间 RMSNorm",
          "norm",
          { ...d, D: expertD },
        );
        r.link(routed, norm.entry);
        routed = project(
          "latentUp",
          "潜空间结果升回隐藏宽度",
          norm.exit,
          expertD,
          d.D,
        );
      }
      const sharedConfig = { ...c, expertWidth: c.expertWidth * sharedCount };
      const shared =
        c.limit || c.situ
          ? expertTemplate(
              r,
              id + "/shared",
              id,
              sharedConfig,
              false,
              `${sharedCount} 个共享专家融合 · ${c.situ ? "SiTU" : "SwiGLU"}`,
            )
          : r.calculation(id + "/shared", id, "共享专家 · SwiGLU", "ffn", {
              ...d,
              I: sharedConfig.expertWidth,
            });
      r.link(input, shared.entry);
      const out = r.tensor(id + "/combined", id, {
        title: "路由专家与共享专家相加",
        name: "Y_moe",
        axes: hidden,
        math: [
          "Y_{\\mathrm{MoE}}=Y_{\\mathrm{routed}}+F_{\\mathrm{shared}}(X)",
        ],
        note: "共享专家处理全部 token。外层残差归属于层结构。",
      });
      r.link(routed, out);
      r.link(shared.exit, out);
      return out;
    },
    [...(c.hash && tokenIds ? [tokenIds] : []), ...(c.multimodal && imageMask ? [imageMask] : [])],
  );
  r.model.items.get(terminal.exit)!.name = "Y_moe";
  r.model.items.get(id)!.routing = c;
  return terminal;
}
