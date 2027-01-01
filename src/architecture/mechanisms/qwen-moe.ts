import { Recipe, axis, hiddenAxes, type Terminal } from "./recipe";
import { glmLinear } from "./glm-attention";
import { expertTemplate } from "./deepseek-moe";
import { qwenTensor as tensor } from "./qwen-ops";
import type { QwenProfile } from "../models/qwen-config";

export function qwenMoe(r: Recipe, id: string, parent: string, c: QwenProfile): Terminal {
  const hidden = hiddenAxes(r.dims), bt = hidden.slice(0, 2);
  return r.group(id, parent, `Qwen MoE · ${c.experts} 选 ${c.topK}${c.sharedWidth ? " + 1 门控共享" : ""}`, hidden,
    "Softmax 评分 → Top-K → 选中权重归一化 → 分发与加权汇合", (input) => {
      const logits = glmLinear(r, id + "/router", id, "专家路由线性评分", input, c.hidden, c.experts,
        [...bt, axis("e", c.experts, "专家")]);
      const probabilities = tensor(r, id + "/probabilities", id, "全部专家 Softmax 概率", "p_expert",
        ["p_{b,t,e}=e^{z_{b,t,e}}/\\sum_{e'}e^{z_{b,t,e'}}"], [...bt, axis("e", c.experts, "专家")], [logits]);
      const selected = tensor(r, id + "/selected", id, `每 token 选择 ${c.topK} 个专家`, "expert_ids",
        [`\\mathcal E_{b,t}=\\operatorname{TopK}_{${c.topK}}(p_{b,t,:})`], [...bt, axis("k", c.topK, "选中专家槽位")], [probabilities]);
      const coefficients = tensor(r, id + "/coefficients", id, "选中概率归一化", "weights",
        ["w_{b,t,k}=p_{b,t,\\mathcal E_k}/\\sum_{u}p_{b,t,\\mathcal E_u}"], [...bt, axis("k", c.topK, "选中专家槽位")], [probabilities, selected]);
      const dispatched = tensor(r, id + "/dispatch", id, "按专家分发并保留 token 原位置映射", "X_experts",
        ["X^{(e)}=\\operatorname{gather}_{(b,t):e\\in\\mathcal E_{b,t}}X_{b,t}"], [], [input, selected],
        "N_e 表示分配给任意专家 e 的 token 数。一个 token 可进入多个专家，原位置用于结果放回。");
      r.model.items.get(dispatched)!.symbolicShape = `[N_e,${c.hidden}]`;
      const config = { experts: c.experts, topK: c.topK, expertWidth: c.expertWidth,
        sharedExperts: 0, routeScale: 1, groups: 1, keptGroups: 1, scoring: "sigmoid" as const, limit: 0 };
      const experts = expertTemplate(r, id + "/experts", id, config, true);
      r.link(dispatched, experts.entry);
      const merged = tensor(r, id + "/merge", id, "放回原 token 并按权重汇合", "Y_routed",
        ["Y_{b,t}=\\sum_{k}w_{b,t,k}E_{\\mathcal E_{b,t,k}}(X_{b,t})"], hidden, [experts.exit, coefficients, selected]);
      if (!c.sharedWidth) return merged;
      const shared = expertTemplate(r, id + "/shared", id, { ...config, expertWidth: c.sharedWidth }, false, "门控共享专家 · SwiGLU");
      r.link(input, shared.entry);
      const gate = glmLinear(r, id + "/sharedGate", id, "共享专家标量门投影", input, c.hidden, 1, [...bt, axis("i", 1, "共享门")]);
      return tensor(r, id + "/result", id, "路由结果与门控共享专家相加", "Y_moe",
        ["Y=Y_{routed}+\\sigma(XW_{sharedGate})\\odot E_{shared}(X)"], hidden, [merged, shared.exit, gate],
        "共享专家处理全部 token。每个 token 的一个标量门沿隐藏通道广播，各路由专家和共享专家的权重独立。");
    });
}
