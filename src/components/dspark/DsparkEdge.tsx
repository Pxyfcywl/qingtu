import { BaseEdge, EdgeLabelRenderer, getSmoothStepPath, Position, type EdgeProps } from '@xyflow/react';
import type { ExplorerFlowEdge } from '../../domain/dspark-graph';

export default function DsparkEdge({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  data,
  style,
  markerEnd,
  label,
}: EdgeProps<ExplorerFlowEdge>) {
  let [path, x, y] = getSmoothStepPath({
    sourceX,
    sourceY,
    targetX,
    targetY,
    sourcePosition,
    targetPosition,
    borderRadius: 8,
    offset: 24,
  });

  if (data?.lane !== undefined) {
    const lane = data.lane;
    path =
      targetPosition === Position.Right
        ? `M ${sourceX} ${sourceY} ${sourcePosition === Position.Right ? '' : `V ${sourceY + 24}`} H ${lane} V ${targetY} H ${targetX}`
        : `M ${sourceX} ${sourceY} V ${sourceY + 16} Q ${sourceX} ${sourceY + 24} ${sourceX + 8} ${sourceY + 24} H ${lane - 8} Q ${lane} ${sourceY + 24} ${lane} ${sourceY + 32} V ${targetY - 32} Q ${lane} ${targetY - 24} ${lane - 8} ${targetY - 24} H ${targetX + 8} Q ${targetX} ${targetY - 24} ${targetX} ${targetY - 16} V ${targetY}`;
    x = lane + 8;
    y = (sourceY + targetY) / 2;
  }

  return (
    <>
      <BaseEdge id={id} path={path} style={style} markerEnd={markerEnd} interactionWidth={14} />
      {label && (
        <EdgeLabelRenderer>
          <span
            className="tensor-edge-label"
            style={{
              transform: `translate(-50%,-50%) translate(${x}px,${y}px)`,
              opacity: style?.opacity,
              color: String(style?.stroke ?? '#607d9c'),
            }}
          >
            {String(label)}
          </span>
        </EdgeLabelRenderer>
      )}
    </>
  );
}
