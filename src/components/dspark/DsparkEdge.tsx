import { BaseEdge, EdgeLabelRenderer, getSmoothStepPath, type EdgeProps } from '@xyflow/react';
import Formula from '../Formula';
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

  if (data?.laneX !== undefined && data.laneSide === 'left') {
    const lane = data.laneX;
    const r = 10;
    const dirY = targetY < sourceY ? -1 : 1;
    if (Math.abs(targetY - sourceY) < r * 2) {
      path = `M ${sourceX} ${sourceY} H ${lane} V ${targetY} H ${targetX}`;
    } else {
      path = `M ${sourceX} ${sourceY} H ${lane + r} Q ${lane} ${sourceY} ${lane} ${sourceY + dirY * r} V ${targetY - dirY * r} Q ${lane} ${targetY} ${lane + r} ${targetY} H ${targetX}`;
    }
    labelX = data.isCycleBack ? lane : lane - 6;
    labelY = data.isCycleBack
      ? (sourceY + targetY) / 2
      : sourceY + dirY * Math.min(Math.abs(targetY - sourceY) * 0.42, 34 + (data.busLaneIdx ?? 0) * 22);
  } else if (data?.laneX !== undefined) {
    const lane = data.laneX;
    const r = 10;
    const dirY = targetY >= sourceY ? 1 : -1;
    if (Math.abs(targetY - sourceY) < r * 2) {
      path = `M ${sourceX} ${sourceY} H ${lane} V ${targetY} H ${targetX}`;
    } else {
      path = `M ${sourceX} ${sourceY} H ${lane - r} Q ${lane} ${sourceY} ${lane} ${sourceY + dirY * r} V ${targetY - dirY * r} Q ${lane} ${targetY} ${lane - r} ${targetY} H ${targetX}`;
    }
    labelX = lane + 6;
    labelY = data.isBus
      ? sourceY + dirY * Math.min(Math.abs(targetY - sourceY) * 0.5, 28 + (data.busLaneIdx ?? 0) * 24)
      : (sourceY + targetY) / 2;
  } else {
    [path, labelX, labelY] = getSmoothStepPath({
      sourceX,
      sourceY,
      targetX,
      targetY,
      sourcePosition,
      targetPosition,
      borderRadius: 9,
      offset: 20,
    });
  }

  const labelTransform =
    data?.laneX !== undefined && data.laneSide === 'right'
      ? `translate(0%, -50%) translate(${labelX}px, ${labelY}px)`
      : data?.laneX !== undefined && data.laneSide === 'left' && !data.isCycleBack
        ? `translate(-100%, -50%) translate(${labelX}px, ${labelY}px)`
        : `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`;

  return (
    <>
      <BaseEdge id={id} path={path} style={style} markerEnd={markerEnd} interactionWidth={16} />
      {label && (
        <EdgeLabelRenderer>
          <span
            className={[
              'dspark-edge-label',
              data?.active ? 'is-active' : '',
              data?.isBus ? 'is-bus' : '',
              data?.isMaskBus ? 'is-mask-bus' : '',
            ]
              .filter(Boolean)
              .join(' ')}
            style={{
              transform: labelTransform,
              opacity: style?.opacity,
            }}
          >
            {typeof label === 'string' && label.startsWith('$') && label.endsWith('$') ? (
              <Formula latex={label.slice(1, -1)} inline />
            ) : (
              String(label)
            )}
          </span>
        </EdgeLabelRenderer>
      )}
    </>
  );
}
