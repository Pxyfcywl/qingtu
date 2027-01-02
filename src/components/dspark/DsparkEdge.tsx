import { BaseEdge, EdgeLabelRenderer, type EdgeProps } from '@xyflow/react';
import Formula from '../Formula';
import type { DsparkFlowEdge, Waypoint } from '../../domain/dspark-graph';

function buildRoundedOrthogonalPath(rawPts: Waypoint[], radius = 7): string {
  // Collapse consecutive duplicate or near-zero segments
  const pts: Waypoint[] = [];
  for (const p of rawPts) {
    const prev = pts[pts.length - 1];
    if (!prev || Math.hypot(p.x - prev.x, p.y - prev.y) > 0.75) {
      pts.push(p);
    }
  }
  // Remove collinear intermediate vertices
  const clean: Waypoint[] = [];
  for (let i = 0; i < pts.length; i++) {
    if (i === 0 || i === pts.length - 1) {
      clean.push(pts[i]);
      continue;
    }
    const a = clean[clean.length - 1];
    const b = pts[i];
    const c = pts[i + 1];
    const collinearX = Math.abs(a.x - b.x) < 0.8 && Math.abs(b.x - c.x) < 0.8;
    const collinearY = Math.abs(a.y - b.y) < 0.8 && Math.abs(b.y - c.y) < 0.8;
    if (!collinearX && !collinearY) clean.push(b);
  }

  if (clean.length === 0) return '';
  if (clean.length === 1) return `M ${clean[0].x} ${clean[0].y}`;
  if (clean.length === 2) {
    return `M ${clean[0].x} ${clean[0].y} L ${clean[1].x} ${clean[1].y}`;
  }

  let d = `M ${clean[0].x} ${clean[0].y}`;
  for (let i = 1; i < clean.length - 1; i++) {
    const prev = clean[i - 1];
    const curr = clean[i];
    const next = clean[i + 1];

    const dx1 = curr.x - prev.x;
    const dy1 = curr.y - prev.y;
    const len1 = Math.hypot(dx1, dy1);

    const dx2 = next.x - curr.x;
    const dy2 = next.y - curr.y;
    const len2 = Math.hypot(dx2, dy2);

    const r = Math.min(radius, len1 * 0.45, len2 * 0.45);
    if (r < 1) {
      d += ` L ${curr.x} ${curr.y}`;
      continue;
    }
    const pInX = curr.x - (dx1 / len1) * r;
    const pInY = curr.y - (dy1 / len1) * r;
    const pOutX = curr.x + (dx2 / len2) * r;
    const pOutY = curr.y + (dy2 / len2) * r;
    d += ` L ${pInX} ${pInY} Q ${curr.x} ${curr.y} ${pOutX} ${pOutY}`;
  }
  const end = clean[clean.length - 1];
  d += ` L ${end.x} ${end.y}`;
  return d;
}

export default function DsparkEdge({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  data,
  style,
  markerEnd,
}: EdgeProps<DsparkFlowEdge>) {
  const wps = data?.waypoints ?? [];
  let alignedPts: Waypoint[];

  if (wps.length <= 2) {
    if (Math.abs(sourceY - targetY) < 1.5) {
      alignedPts = [
        { x: sourceX, y: sourceY },
        { x: targetX, y: sourceY },
      ];
    } else {
      const midX = (sourceX + targetX) / 2;
      alignedPts = [
        { x: sourceX, y: sourceY },
        { x: midX, y: sourceY },
        { x: midX, y: targetY },
        { x: targetX, y: targetY },
      ];
    }
  } else {
    const mid = wps.slice(1, -1).map((p) => ({ ...p }));
    // Snap first horizontal exit to exact ReactFlow sourceY and final horizontal entry to exact targetY
    mid[0].y = sourceY;
    mid[mid.length - 1].y = targetY;
    // Guarantee strict Left->Right monotonicity against ReactFlow handle border offsets
    if (!data?.isLoopBack) {
      const firstX = Math.max(mid[0].x, sourceX + 6);
      if (firstX !== mid[0].x) {
        if (mid.length >= 2 && Math.abs(mid[1].x - mid[0].x) < 0.8) mid[1].x = firstX;
        mid[0].x = firstX;
      }
      const lastIdx = mid.length - 1;
      const lastX = Math.min(mid[lastIdx].x, targetX - 6);
      if (lastX !== mid[lastIdx].x) {
        if (mid.length >= 2 && Math.abs(mid[lastIdx - 1].x - mid[lastIdx].x) < 0.8) {
          mid[lastIdx - 1].x = lastX;
        }
        mid[lastIdx].x = lastX;
      }
    }
    alignedPts = [{ x: sourceX, y: sourceY }, ...mid, { x: targetX, y: targetY }];
  }

  const path = buildRoundedOrthogonalPath(alignedPts, 7);
  const opacity = typeof style?.opacity === 'number' ? style.opacity : 1;
  const wireColor = data?.wireColor ?? '#2563eb';
  const pills =
    data?.busPills ??
    (data?.busLabel && data.busLabelPos
      ? [{ text: data.busLabel, x: data.busLabelPos.x, y: data.busLabelPos.y }]
      : []);

  return (
    <>
      {/* Subtle canvas-colored bridge halo so 90° wire crossings stay visually separated */}
      <path
        d={path}
        fill="none"
        stroke="#f7f9fc"
        strokeWidth={data?.active ? 5.6 : 4.4}
        strokeLinecap="round"
        strokeLinejoin="round"
        style={{ opacity: opacity > 0.3 ? 0.94 : 0, pointerEvents: 'none' }}
      />
      <BaseEdge id={id} path={path} style={style} markerEnd={markerEnd} interactionWidth={14} />

      {pills.length > 0 && (
        <EdgeLabelRenderer>
          {pills.map((pill, idx) => (
            <span
              key={`${id}-pill-${idx}`}
              className={[
                'dspark-bus-pill',
                data?.isLoopBack ? 'is-loopback' : 'is-bus',
              ].join(' ')}
              style={{
                transform: `translate(-50%, -50%) translate(${pill.x}px, ${pill.y}px)`,
                opacity,
                ...(data?.isLoopBack
                  ? undefined
                  : {
                      borderColor: wireColor,
                      color: wireColor,
                    }),
              }}
            >
              {data?.isLoopBack ? (
                <Formula latex={pill.text} inline />
              ) : (
                <code>{pill.text}</code>
              )}
            </span>
          ))}
        </EdgeLabelRenderer>
      )}
    </>
  );
}
