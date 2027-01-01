import type { Node, Edge } from "@xyflow/react";
import type { MoeConfig } from "../models/deepseek-config";
import type {
  CalculationData,
  ComputationKind,
  Dimensions,
} from "../computation/types";
export type Axis = { name: string; symbol: string; size: number };
export type RepeatDefinition = {
  start: number;
  end: number;
  iteration: number;
  bodyId: string;
  bodyIds?: string[];
  unit?: "step" | "token";
  label?: string;
  bounded?: boolean;
  step?: number;
  selectionId?: string;
  note?: string;
  leftLoop?: boolean;
  footnote?: string;
  initial: string;
  current: string;
  next: string;
  result: string;
};
export type Context = {
  kind: ComputationKind | "architecture";
  key: string;
  branch: "Q" | "K";
  dims: Dimensions;
  hiddenNorm: boolean;
  sourceId: string;
};
export type TensorItem = {
  id: string;
  title: string;
  name: string;
  formula: string;
  math?: string[];
  symbolicShape?: string;
  role?: string;
  explanation?: { summary: string; steps: { label: string; latex: string }[] };
  element?: (indices: number[]) => string;
  valueAt?: (indices: number[]) => number;
  repeat?: RepeatDefinition;
  layerView?: {
    start: number;
    end: number;
    selected: number;
    step: number;
    key: string;
    label: string;
  };
  layerSpan?: { start: number; end: number };
  boundaryState?: boolean;
  boundarySource?: string;
  continuation?: "模型输出" | "下一步状态" | "后续层交接" | "下一轮观察";
  sideState?: boolean;
  routing?: MoeConfig;
  endpoint?: "tokens" | "logits" | "actions";
  phase?: "initial" | "iteration" | "result";
  shape: string;
  axes: Axis[];
  color: string;
  parent?: string;
  children?: string[];
  detail?: CalculationData["detail"];
  entries?: string[][];
  note?: string;
  inputs?: { id: string; name: string }[];
  context: Context;
};
export type TensorLink = {
  id: string;
  source: string;
  target: string;
  port: string;
  label?: string;
};
export type TensorModel = {
  items: Map<string, TensorItem>;
  links: TensorLink[];
  roots: string[];
  notes: string[];
};
export type ExplorerPort = { id: string; name: string; tensorId: string; side?: boolean; shared?: boolean };
export type ExplorerData = {
  item: TensorItem;
  open: boolean;
  width: number;
  height: number;
  inputs: ExplorerPort[];
  outputs: ExplorerPort[];
  trace: "selected" | "upstream" | "downstream" | "related" | "muted" | "none";
  group: boolean;
  loopPath?: string;
  loopFrame?: { x: number; y: number; width: number; height: number };
};
export type ExplorerFlowNode = Node<ExplorerData, "tensorItem">;
export type ExplorerFlowEdge = Edge<
  {
    links: string[];
    tensorId: string;
    lane?: number;
    phase?: TensorItem["phase"];
  },
  "tensorLink"
> & { pathOptions?: { borderRadius: number; offset: number } };
