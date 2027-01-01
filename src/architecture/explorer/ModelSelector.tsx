import { useState } from "react";
import type { ArchitectureDocument } from "../model";
import {
  builtinModel,
  builtinModels,
  modelFamilies,
  type ModelFamily,
} from "../models/catalog";

export default function ModelSelector({
  document,
  onOpen,
}: {
  document: ArchitectureDocument;
  onOpen: (kind: string) => void;
}) {
  const current = builtinModel(document);
  const [family, setFamily] = useState<ModelFamily>(
    current?.family ?? "deepseek",
  );
  return (
    <div className="tensor-builtins">
      <label className="tensor-model-choice">
        模型家族
        <select
          aria-label="模型家族"
          value={family}
          onChange={(event) => setFamily(event.target.value as ModelFamily)}
        >
          {modelFamilies.map((item) => (
            <option key={item.id} value={item.id}>
              {item.title}
            </option>
          ))}
        </select>
      </label>
      <label className="tensor-model-choice">
        具体模型
        <select
          aria-label="具体模型"
          value={current?.family === family ? current.id : ""}
          onChange={(event) => onOpen(event.target.value)}
        >
          <option value="" disabled>
            选择具体模型
          </option>
          {builtinModels
            .filter((item) => item.family === family)
            .map((item) => (
              <option key={item.id} value={item.id}>
                {item.title}
              </option>
            ))}
        </select>
      </label>
      {current?.family !== family && <small>选择具体模型后切换画布</small>}
    </div>
  );
}
