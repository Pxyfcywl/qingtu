import type { ArchitectureDocument } from "../model";
import { deepseekProfiles, deepseekDocument } from "./deepseek-config";
import { r1Document } from "./r1-config";
import { glmProfiles, glmDocument } from "./glm-config";

import { isMinimind, minimindDocument } from "./minimind-config";
import { kimiProfiles, kimiDocument } from "./kimi-config";

import { qwenProfiles, qwenDocument } from "./qwen-config";

import { vlaProfiles, vlaDocument } from "./vla-config";

export type ModelFamily = "minimind" | "deepseek" | "glm" | "kimi" | "qwen" | "pi" | "openvla";
export const modelFamilies = [
  { id: "minimind", title: "minimind" },
  { id: "deepseek", title: "DeepSeek" },
  { id: "glm", title: "GLM" },
  { id: "kimi", title: "Kimi" },
  { id: "qwen", title: "Qwen" },
  { id: "pi", title: "π · VLA" },
  { id: "openvla", title: "OpenVLA · VLA" },
] as const;
export const builtinModels = [
  {
    id: "minimind-v1",
    family: "minimind" as ModelFamily,
    title: "minimind-v1",
  },
  {
    id: "deepseek-r1",
    family: "deepseek" as ModelFamily,
    title: "DeepSeek-R1 · 671B",
  },
  ...deepseekProfiles.map((c) => ({
    id: c.id,
    family: "deepseek" as ModelFamily,
    title: `${c.name} · ${c.size}`,
  })),
  ...glmProfiles.map((c) => ({
    id: c.id,
    family: "glm" as ModelFamily,
    title: `${c.name} · ${c.size}`,
  })),
  ...qwenProfiles.map((c) => ({ id: c.id, family: "qwen" as ModelFamily, title: c.name })),
  ...kimiProfiles.map((c) => ({
    id: c.id,
    family: "kimi" as ModelFamily,
    title: `${c.name} · ${c.size}`,
  })),
  ...vlaProfiles.map(c => ({ id: c.id, family: c.family as ModelFamily, title: c.name })),
];
export const builtinModel = (doc: ArchitectureDocument) =>
  isMinimind(doc)
    ? builtinModels[0]
    : builtinModels.find((c) =>
        doc.nodes.some((node) => node.data.kind === c.id),
      );
export const isBuiltinModel = (doc: ArchitectureDocument) =>
  !!builtinModel(doc) && !isMinimind(doc);
export function builtinDocument(kind: string) {
  if (kind === "minimind-v1") return minimindDocument();
  if (kind === "deepseek-r1") return r1Document();
  const vla = vlaProfiles.find(c => c.id === kind);
  if (vla) return vlaDocument(vla);
  const deepseek = deepseekProfiles.find((c) => c.id === kind);
  if (deepseek) return deepseekDocument(deepseek);
  const glm = glmProfiles.find((c) => c.id === kind);
  if (glm) return glmDocument(glm);
  const qwen = qwenProfiles.find((c) => c.id === kind);
  if (qwen) return qwenDocument(qwen);
  const kimi = kimiProfiles.find((c) => c.id === kind);
  return kimi ? kimiDocument(kimi) : undefined;
}
