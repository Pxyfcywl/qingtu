import { expect, it } from "vitest";
import { buildTensorModel, projectTensorModel } from "../src/architecture/explorer/model";
import { deepseekProfiles, deepseekDocument, deepseekDimensions } from "../src/architecture/models/deepseek-config";
import { glmProfiles, glmDocument, glmDimensions } from "../src/architecture/models/glm-config";
import { kimiProfiles, kimiDocument, kimiDimensions } from "../src/architecture/models/kimi-config";
import { builtinDocument } from "../src/architecture/models/catalog";
import { r1Dimensions } from "../src/architecture/models/r1-config";

it("DeepSeek、GLM、Kimi 收起态没有无连线的根级张量", () => {
  const entries = [
    { doc: builtinDocument("deepseek-r1")!, dims: r1Dimensions() },
    ...deepseekProfiles.map(c => ({ doc: deepseekDocument(c), dims: deepseekDimensions(c) })),
    ...glmProfiles.map(c => ({ doc: glmDocument(c), dims: glmDimensions(c) })),
    ...kimiProfiles.map(c => ({ doc: kimiDocument(c), dims: kimiDimensions(c) })),
  ];
  for (const { doc, dims } of entries) {
    const view = projectTensorModel(buildTensorModel(doc, dims), new Set(), null);
    const connected = new Set(view.edges.flatMap(e => [e.source, e.target]));
    expect(view.nodes.filter(n => !connected.has(n.id)).map(n => n.id), doc.title).toEqual([]);
  }
});
