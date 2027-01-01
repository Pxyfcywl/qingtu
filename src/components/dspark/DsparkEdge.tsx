import { BaseEdge, EdgeLabelRenderer, getSmoothStepPath, type EdgeProps } from '@xyflow/react';
import type { DsparkFlowEdge } from '../../domain/dspark-graph';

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
}: EdgeProps<DsparkFlowEdge>) {
  let path = '';
  let labelX = 0;
  let labelY = 0;

  if (data?.routeSide === 'leftLoop') {
    const laneX = Math.min(sourceX, targetX) - 44;
    path = `M ${sourceX} ${sourceY} H ${laneX + 10} Q ${laneX} ${sourceY} ${laneX} ${sourceY - 10} V ${targetY + 10} Q ${laneX} ${targetY} ${laneX + 10} ${targetY} H ${targetX}`;
    labelX = laneX;
    labelY = (sourceY + targetY) / 2;
  } else {
    [path, labelX, labelY] = getSmoothStepPath({
      sourceX,
      sourceY,
      targetX,
      targetY,
      sourcePosition,
      targetPosition,
      borderRadius: 10,
      offset: 20,
    });
  }

  return (
    <>
      <BaseEdge
        id={id}
        path={path}
        style={style}
        markerEnd={markerEnd}
        interactionWidth={18}
      />
      {label && (
        <EdgeLabelRenderer>
          <span
            className={[
              'dspark-edge-label',
              data?.active ? 'is-active' : '',
              data?.backwardGrad ? 'is-grad' : '',
              data?.stopGrad ? 'is-stop' : '',
            ]
              .filter(Boolean)
              .join(' ')}
            style={{
              transform:
                data?.routeSide === 'leftLoop'
                  ? `translate(-100%, -50%) translate(${labelX - 8}px, ${labelY}px)`
                  : `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`,
              opacity: style?.opacity,
            }}
          >
            {String(label)}
          </span>
        </EdgeLabelRenderer>
      )}
    </>
  );
}
