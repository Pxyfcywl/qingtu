import { preset, type ArchitectureDocument } from "../model";

const originalKinds = [
  "embedding",
  "norm",
  "attention",
  "add",
  "norm",
  "ffn",
  "add",
  "output",
];

export function isMinimind(doc: ArchitectureDocument) {
  return (
    doc.modelId === "minimind-v1" ||
    (["Transformer 残差块", "minimind-v1"].includes(doc.title) &&
      doc.nodes.length === originalKinds.length &&
      doc.nodes.every(
        (node, index) => node.data.kind === originalKinds[index],
      ) &&
      doc.edges.length === 9)
  );
}

export const minimindDocument = () => preset("residual");
