import { MarkerType, type Edge, type Node } from '@xyflow/react';
import { DSPARK_MODEL_PRESETS, type DsparkMode, type DsparkModelPreset } from './dspark-cases';

// ============================================================================
// 1. Semantic Axis Colors & KaTeX Dimension Helpers
// ============================================================================

export const axisColors: Record<string, string> = {
  b: '#2674b8', // Batch
  h: '#0a8478', // Heads
  t: '#bd6712', // Draft / Query positions
  s: '#a1732c', // Context / Key positions
  n: '#a1732c', // Anchor blocks
  k: '#bd6712', // Intra-block slots
  j: '#8551b6', // Rotary pairs / Low-rank
  i: '#b84f73', // Hidden / Head channels
  v: '#7b4bb7', // Vocabulary / Scalar
};

export type AxisSpec = {
  symbol: string;
  size: number | string;
  meaning: string;
};

export const ax = (symbol: string, size: number | string, meaning: string): AxisSpec => ({
  symbol,
  size,
  meaning,
});

export function tintAxis(symbol: string, tex: string | number): string {
  const color = axisColors[symbol] ?? '#526b84';
  return `{\\color{${color}}{${tex}}}`;
}

export function formatShapeLatex(axes: AxisSpec[], scalarText?: string): string {
  if (scalarText) return `{\\color{#7b4bb7}{${scalarText}}}`;
  if (!axes.length) return `{\\color{#7b4bb7}{\\text{标量}}}`;
  return `\\left[${axes.map((a) => tintAxis(a.symbol, a.size)).join(',\\,')}\\right]`;
}

// ============================================================================
// 2. Left-to-Right Schematic Primitives & Modal Metadata
// ============================================================================

export type StageTone = 'blue' | 'amber' | 'teal' | 'purple' | 'indigo' | 'green' | 'rose';

export interface DsparkModalDetail {
  id: string;
  kind: 'variable' | 'formula';
  stageTitle: string;
  stageTone: StageTone;
  name: string;
  aliasTo?: string;
  shapeLatex: string;
  axes: AxisSpec[];
  summary: string;
  upperMathLatex?: string;
  lowerParamLatex?: string;
  sourceFile: string;
  sourceSymbol: string;
  upstreamNames: string[];
  downstreamNames: string[];
}

export type SchematicNodeKind = 'stageOval' | 'loopFrame' | 'varCard' | 'formulaCard';

export interface StageOvalData extends Record<string, unknown> {
  kind: 'stageOval';
  title: string;
  tone: StageTone;
  guideHeight: number;
}

export interface LoopFrameData extends Record<string, unknown> {
  kind: 'loopFrame';
  badge: string; // e.g. "×5" or "×7"
  subtitleLatex: string;
  tone: StageTone;
}

export interface VarCardData extends Record<string, unknown> {
  kind: 'varCard';
  id: string;
  name: string;
  aliasTo?: string;          // In-box dashed rename: a ---> b
  aliasShapeLatex?: string;  // Optional accumulated shape after loop rename
  nextRoundTag?: string;     // Cross-round handover badge: e.g. "↪ 下轮 K_past"
  shapeLatex: string;
  isWeight?: boolean;
  inPorts: string[];
  outPorts: string[];
  trace: 'selected' | 'upstream' | 'downstream' | 'muted' | 'none';
  detail: DsparkModalDetail;
}

export interface FormulaCardData extends Record<string, unknown> {
  kind: 'formulaCard';
  id: string;
  upperLatex: string;      // Pure single mathematical expression above divider
  lowerLatex?: string;     // Local helper definitions + weight shapes & constants below divider
  inPorts: string[];
  outPorts: string[];
  trace: 'selected' | 'upstream' | 'downstream' | 'muted' | 'none';
  detail: DsparkModalDetail;
}

export type DsparkSchematicNodeData =
  | StageOvalData
  | LoopFrameData
  | VarCardData
  | FormulaCardData;

export interface Waypoint {
  x: number;
  y: number;
}

export const SCHEMATIC_WIRE_PALETTE = [
  '#2563eb', // Royal Blue
  '#0d9488', // Teal
  '#7c3aed', // Vivid Violet
  '#e11d48', // Crimson Rose
  '#16a34a', // Emerald Green
  '#d97706', // Warm Amber
  '#0284c7', // Cerulean Sky
  '#c026d3', // Magenta Fuchsia
  '#4f46e5', // Deep Indigo
  '#b45309', // Copper Rust
  '#059669', // Jade
  '#9333ea', // Amethyst
] as const;

export interface BusPillAnchor {
  text: string;
  x: number;
  y: number;
}

export interface DsparkSchematicEdgeData extends Record<string, unknown> {
  waypoints: Waypoint[];
  wireColor: string;
  isAssignment?: boolean;
  isLoopBack?: boolean;
  isBus?: boolean;
  busLabel?: string;
  busLabelPos?: Waypoint;
  busPills?: BusPillAnchor[];
  sourceVarId: string;
  targetNodeId: string;
  active?: boolean;
}

export type DsparkFlowNode = Node<DsparkSchematicNodeData>;
export type DsparkFlowEdge = Edge<DsparkSchematicEdgeData, 'dsparkEdge'>;

// ============================================================================
// 3. Declarative Column-by-Column Schematic Builder & Orthogonal Bus Router
// ============================================================================

interface RawStageDef {
  id: string;
  title: string;
  tone: StageTone;
  startCol: number;
  endCol: number;
}

interface RawLoopDef {
  id: string;
  badge: string;
  subtitleLatex: string;
  tone: StageTone;
  startCol: number;
  endCol: number;
  fromVarId: string;
  toFormulaId: string;
  loopLabelLatex: string;
}

interface RawVarSpec {
  id: string;
  col: number;
  row: number;
  name: string;
  aliasTo?: string;
  aliasAxes?: AxisSpec[];
  nextRoundTag?: string;
  axes: AxisSpec[];
  scalarLatex?: string;
  isWeight?: boolean;
  summary: string;
  sourceFile: string;
  sourceSymbol: string;
}

interface RawFormulaSpec {
  id: string;
  col: number;
  row: number;
  inputs: string[];       // Var IDs feeding into this formula
  outputVarId: string;    // Assigned output variable in the same (col, row) or split outputs
  extraOutputVarIds?: string[];
  upperLatex: string;
  lowerLatex?: string;
  widthHint?: number;
  heightHint?: number;
  summary: string;
  sourceFile: string;
  sourceSymbol: string;
}

export interface DsparkSchematicModel {
  id: string;
  mode: DsparkMode;
  nodes: DsparkFlowNode[];
  edges: DsparkFlowEdge[];
  details: Map<string, DsparkModalDetail>;
  upstreamOf: Map<string, Set<string>>;
  downstreamOf: Map<string, Set<string>>;
  bounds: { width: number; height: number };
}

class SchematicBuilder {
  readonly stages: RawStageDef[] = [];
  readonly loops: RawLoopDef[] = [];
  readonly vars = new Map<string, RawVarSpec>();
  readonly formulas = new Map<string, RawFormulaSpec>();

  addStage(id: string, title: string, tone: StageTone, startCol: number, endCol = startCol) {
    this.stages.push({ id, title, tone, startCol, endCol });
  }

  addLoop(spec: RawLoopDef) {
    this.loops.push(spec);
  }

  addVar(spec: RawVarSpec): string {
    this.vars.set(spec.id, spec);
    return spec.id;
  }

  addFormula(spec: RawFormulaSpec): string {
    this.formulas.set(spec.id, spec);
    return spec.id;
  }

  private stageForCol(col: number): RawStageDef {
    return (
      this.stages.find((s) => col >= s.startCol && col <= s.endCol) ?? {
        id: `col-${col}`,
        title: `阶段 ${col + 1}`,
        tone: 'blue',
        startCol: col,
        endCol: col,
      }
    );
  }

  private estimateVarBox(v: RawVarSpec): { width: number; height: number } {
    const shapeStr = v.scalarLatex ?? v.axes.map((a) => String(a.size)).join(', ');
    const aliasShapeStr = v.aliasAxes ? v.aliasAxes.map((a) => String(a.size)).join(', ') : '';
    const mainRowW = v.name.length * 8.6 + shapeStr.length * 7.8 + (v.isWeight ? 86 : 56);
    const aliasRowW = v.aliasTo
      ? (v.aliasTo.length + 3) * 8.4 + aliasShapeStr.length * 7.6 + 52
      : 0;
    const width = Math.max(182, Math.min(286, Math.ceil(Math.max(mainRowW, aliasRowW))));
    let height = 64;
    if (v.aliasTo) height += 30;
    if (v.nextRoundTag) height += 24;
    return { width, height };
  }

  private estimateFormulaBox(f: RawFormulaSpec): { width: number; height: number } {
    const stripTex = (s: string) =>
      s
        .replace(/\\(?:displaystyle|operatorname|mathrm|mathbb|mathcal|left|right|Big|big|lfloor|rfloor|sqrt|frac|sum|prod|min|max|cos|sin|exp|log|cdot|odot|quad|qquad|text|begin|end|aligned|cases)/g, ' ')
        .replace(/[{}_^\\]/g, '')
        .trim();

    const upClean = stripTex(f.upperLatex);
    const lowClean = f.lowerLatex ? stripTex(f.lowerLatex) : '';
    const autoW = Math.max(216, Math.min(430, Math.max(upClean.length * 7.8 + 72, lowClean.length * 6.8 + 64)));
    const width = f.widthHint ?? autoW;

    const hasCases = f.upperLatex.includes('\\begin{cases}');
    const hasAligned = f.upperLatex.includes('\\begin{aligned}');
    const hasTallOp = /\\(?:frac|sum_|prod_|sqrt)/.test(f.upperLatex);
    let upperH = 54;
    if (hasCases) upperH = 118;
    else if (hasAligned) upperH = 98;
    else if (hasTallOp) upperH = 84;

    const lowerH = f.lowerLatex
      ? /\\(?:frac|sum_)/.test(f.lowerLatex)
        ? 54
        : 38
      : 0;
    const height = f.heightHint ?? upperH + lowerH + 16;
    return { width, height };
  }

  compile(id: string, mode: DsparkMode): DsparkSchematicModel {
    const maxCol = Math.max(
      0,
      ...[...this.vars.values()].map((v) => v.col),
      ...[...this.formulas.values()].map((f) => f.col)
    );

    const varSizes = new Map<string, { width: number; height: number }>();
    for (const [vid, v] of this.vars) varSizes.set(vid, this.estimateVarBox(v));

    const formulaSizes = new Map<string, { width: number; height: number }>();
    for (const [fid, f] of this.formulas) formulaSizes.set(fid, this.estimateFormulaBox(f));

    // Group items per column & row
    const colFormulaW = new Array<number>(maxCol + 1).fill(0);
    const colVarW = new Array<number>(maxCol + 1).fill(0);
    const colRows = new Map<number, number[]>();

    for (const v of this.vars.values()) {
      colVarW[v.col] = Math.max(colVarW[v.col], varSizes.get(v.id)!.width);
      const list = colRows.get(v.col) ?? [];
      if (!list.includes(v.row)) list.push(v.row);
      colRows.set(v.col, list);
    }
    for (const f of this.formulas.values()) {
      colFormulaW[f.col] = Math.max(colFormulaW[f.col], formulaSizes.get(f.id)!.width);
      const list = colRows.get(f.col) ?? [];
      if (!list.includes(f.row)) list.push(f.row);
      colRows.set(f.col, list);
    }
    for (const list of colRows.values()) list.sort((a, b) => a - b);

    // Enforce strict Left-to-Right progression (zero fold-back / U-turn dependencies)
    for (const f of this.formulas.values()) {
      for (const srcId of f.inputs) {
        const sv = this.vars.get(srcId);
        if (!sv) {
          throw new Error(`Unknown input variable ${srcId} referenced by formula ${f.id}`);
        }
        if (f.col <= sv.col) {
          throw new Error(
            `Fold-back dependency forbidden in L->R schematic: ${srcId} (col ${sv.col}) -> ${f.id} (col ${f.col})`
          );
        }
      }
    }

    // Precompute column row heights & relative Y centers [0..maxBodyH] (independent of CARDS_TOP_Y)
    const ROW_GAP = 32;
    const formulaByColRow = new Map<string, RawFormulaSpec>();
    for (const f of this.formulas.values()) formulaByColRow.set(`${f.col}:${f.row}`, f);

    const varsByColRow = new Map<string, RawVarSpec[]>();
    for (const v of this.vars.values()) {
      const k = `${v.col}:${v.row}`;
      varsByColRow.set(k, [...(varsByColRow.get(k) ?? []), v]);
    }

    const colRowHeights = new Map<string, number>();
    const colTotalH = new Array<number>(maxCol + 1).fill(0);
    for (let c = 0; c <= maxCol; c++) {
      const rows = colRows.get(c) ?? [];
      let sumH = 0;
      for (const r of rows) {
        const k = `${c}:${r}`;
        const f = formulaByColRow.get(k);
        const vs = varsByColRow.get(k) ?? [];
        const fH = f ? formulaSizes.get(f.id)!.height : 0;
        const vStackH = vs.reduce(
          (s, v, idx) => s + varSizes.get(v.id)!.height + (idx > 0 ? 14 : 0),
          0
        );
        const rH = Math.max(64, fH, vStackH);
        colRowHeights.set(k, rH);
        sumH += rH;
      }
      sumH += Math.max(0, rows.length - 1) * ROW_GAP;
      colTotalH[c] = sumH;
    }

    const maxBodyH = Math.max(360, ...colTotalH);

    const relCenterY = new Map<string, number>();
    for (let c = 0; c <= maxCol; c++) {
      const rows = colRows.get(c) ?? [];
      let y = (maxBodyH - colTotalH[c]) / 2;
      for (const r of rows) {
        const k = `${c}:${r}`;
        const rH = colRowHeights.get(k)!;
        const centerY = y + rH / 2;
        const f = formulaByColRow.get(k);
        const vs = varsByColRow.get(k) ?? [];
        if (f) relCenterY.set(f.id, centerY);
        if (vs.length === 1) {
          relCenterY.set(vs[0].id, centerY);
        } else if (vs.length > 1) {
          const stackH = vs.reduce(
            (s, v, idx) => s + varSizes.get(v.id)!.height + (idx > 0 ? 14 : 0),
            0
          );
          let vy = centerY - stackH / 2;
          for (const v of vs) {
            const vH = varSizes.get(v.id)!.height;
            relCenterY.set(v.id, vy + vH / 2);
            vy += vH + 14;
          }
        }
        y += rH + ROW_GAP;
      }
    }

    const inSameLoop = (colA: number, colB: number): RawLoopDef | undefined =>
      this.loops.find(
        (lp) => colA >= lp.startCol && colA <= lp.endCol && colB >= lp.startCol && colB <= lp.endCol
      );

    // Partition multi-column skip sources into intra-loop bottom skips vs upper/lower global buses
    const busTargetsBySrc = new Map<string, RawFormulaSpec[]>();
    const intraLoopBottomSkips: { fId: string; srcId: string; loopId: string; span: number }[] = [];

    // Track exact distinct vertical lane keys per alley c:
    // - left group: signals exiting col (c - 1) (adjacent and/or bus-rise share one spine per srcId)
    // - right group: bus-drop signals entering formulas in col c from col <= (c - 2)
    const alleyLeftSources = new Map<number, string[]>();
    const alleyRightDrops = new Map<number, string[]>();
    const addUnique = (map: Map<number, string[]>, col: number, val: string) => {
      const list = map.get(col) ?? [];
      if (!list.includes(val)) list.push(val);
      map.set(col, list);
    };

    for (const f of this.formulas.values()) {
      for (const srcId of f.inputs) {
        const sv = this.vars.get(srcId)!;
        if (f.col === sv.col + 1) {
          addUnique(alleyLeftSources, f.col, srcId);
        } else {
          addUnique(alleyLeftSources, sv.col + 1, srcId);
          addUnique(alleyRightDrops, f.col, srcId);
          const sharedLoop = inSameLoop(sv.col, f.col);
          if (sharedLoop) {
            intraLoopBottomSkips.push({
              fId: f.id,
              srcId,
              loopId: sharedLoop.id,
              span: f.col - sv.col,
            });
          } else {
            busTargetsBySrc.set(srcId, [...(busTargetsBySrc.get(srcId) ?? []), f]);
          }
        }
      }
    }

    // Choose upper vs lower bus by minimum vertical Manhattan excursion (avoids full-height cross-canvas drops)
    const upperBusSources: string[] = [];
    const lowerBusSources: string[] = [];
    const busMaxCol = new Map<string, number>();

    for (const [srcId, targets] of busTargetsBySrc) {
      const maxTCol = Math.max(...targets.map((t) => t.col));
      busMaxCol.set(srcId, maxTCol);
      const sY = relCenterY.get(srcId) ?? maxBodyH / 2;
      const costUpper =
        sY + targets.reduce((acc, t) => acc + (relCenterY.get(t.id) ?? maxBodyH / 2), 0);
      const costLower =
        maxBodyH -
        sY +
        targets.reduce((acc, t) => acc + (maxBodyH - (relCenterY.get(t.id) ?? maxBodyH / 2)), 0);
      if (costUpper <= costLower) {
        upperBusSources.push(srcId);
      } else {
        lowerBusSources.push(srcId);
      }
    }

    // Nested VLSI channel ordering:
    // Upper bus: index 0 is highest (outermost) -> longest spans outside, shortest skips closest to card tops!
    upperBusSources.sort((a, b) => {
      const svA = this.vars.get(a)!;
      const svB = this.vars.get(b)!;
      const spanDiff = (busMaxCol.get(b)! - svB.col) - (busMaxCol.get(a)! - svA.col);
      return spanDiff !== 0 ? spanDiff : svA.col - svB.col;
    });
    // Lower bus: index 0 is highest (closest to card bottoms) -> shortest skips inside, longest spans lowest!
    lowerBusSources.sort((a, b) => {
      const svA = this.vars.get(a)!;
      const svB = this.vars.get(b)!;
      const spanDiff = (busMaxCol.get(a)! - svA.col) - (busMaxCol.get(b)! - svB.col);
      return spanDiff !== 0 ? spanDiff : svA.col - svB.col;
    });
    intraLoopBottomSkips.sort((a, b) => a.span - b.span);

    const BUS_TRACK_STEP = 21;
    const LANE_STEP = 18;
    const ALLEY_PAD = 22;
    const ASSIGN_GAP = 36;
    const OVAL_Y = 22;
    const OVAL_H = 40;
    const UPPER_BUS_START_Y = OVAL_Y + OVAL_H + 24;
    const upperBusZoneH =
      upperBusSources.length > 0 ? upperBusSources.length * BUS_TRACK_STEP + 20 : 12;
    const LOOP_TOP_PAD = this.loops.length > 0 ? 52 : 16;
    const CARDS_TOP_Y = UPPER_BUS_START_Y + upperBusZoneH + LOOP_TOP_PAD;

    // Horizontal X coordinates of every column & inter-column routing alley
    const colX = new Array<number>(maxCol + 1).fill(0);
    const colW = new Array<number>(maxCol + 1).fill(0);
    const alleyLeftX = new Array<number>(maxCol + 1).fill(0); // Alley before col c
    const alleyWidth = new Array<number>(maxCol + 1).fill(0);

    let curX = 36;
    for (let c = 0; c <= maxCol; c++) {
      if (c > 0) {
        const crossesLoopBorder = this.loops.some((lp) => lp.startCol === c || lp.endCol === c - 1);
        const laneCount =
          (alleyLeftSources.get(c)?.length ?? 0) + (alleyRightDrops.get(c)?.length ?? 0);
        const aW =
          Math.max(80, ALLEY_PAD * 2 + Math.max(0, laneCount - 1) * LANE_STEP) +
          (crossesLoopBorder ? 26 : 0);
        alleyLeftX[c] = curX;
        alleyWidth[c] = aW;
        curX += aW;
      }
      colX[c] = curX;
      colW[c] = colFormulaW[c] > 0 ? colFormulaW[c] + ASSIGN_GAP + colVarW[c] : colVarW[c];
      curX += colW[c];
    }
    const totalCanvasWidth = curX + 48;

    // Exact node positions
    const nodePos = new Map<string, { x: number; y: number; width: number; height: number }>();

    for (let c = 0; c <= maxCol; c++) {
      const rows = colRows.get(c) ?? [];
      const topOffset = CARDS_TOP_Y + (maxBodyH - colTotalH[c]) / 2;
      let y = topOffset;
      const hasF = colFormulaW[c] > 0;
      const splitX = colX[c] + colFormulaW[c];

      for (const r of rows) {
        const k = `${c}:${r}`;
        const rH = colRowHeights.get(k)!;
        const centerY = y + rH / 2;
        const f = formulaByColRow.get(k);
        const vs = varsByColRow.get(k) ?? [];

        if (f) {
          const fSz = formulaSizes.get(f.id)!;
          nodePos.set(f.id, {
            x: splitX - fSz.width,
            y: centerY - fSz.height / 2,
            width: fSz.width,
            height: fSz.height,
          });
        }

        if (vs.length === 1) {
          const v = vs[0];
          const vSz = varSizes.get(v.id)!;
          const vx = hasF ? splitX + ASSIGN_GAP : colX[c] + (colVarW[c] - vSz.width) / 2;
          nodePos.set(v.id, {
            x: vx,
            y: centerY - vSz.height / 2,
            width: vSz.width,
            height: vSz.height,
          });
        } else if (vs.length > 1) {
          const stackH = vs.reduce(
            (s, v, idx) => s + varSizes.get(v.id)!.height + (idx > 0 ? 14 : 0),
            0
          );
          let vy = centerY - stackH / 2;
          for (const v of vs) {
            const vSz = varSizes.get(v.id)!;
            const vx = hasF ? splitX + ASSIGN_GAP : colX[c] + (colVarW[c] - vSz.width) / 2;
            nodePos.set(v.id, { x: vx, y: vy, width: vSz.width, height: vSz.height });
            vy += vSz.height + 14;
          }
        }

        y += rH + ROW_GAP;
      }
    }

    const cardsBottomY = CARDS_TOP_Y + maxBodyH;
    const intraSkipZoneH =
      intraLoopBottomSkips.length > 0 ? intraLoopBottomSkips.length * BUS_TRACK_STEP + 20 : 0;
    const LOOP_BOTTOM_Y = cardsBottomY + intraSkipZoneH + 22;
    const LOWER_BUS_START_Y = LOOP_BOTTOM_Y + 24;
    const lowerBusZoneH =
      lowerBusSources.length > 0 ? lowerBusSources.length * BUS_TRACK_STEP + 26 : 20;
    const totalCanvasHeight = LOWER_BUS_START_Y + lowerBusZoneH + 24;

    // Assign exact bus Y tracks
    const upperBusY = new Map<string, number>();
    const busTrackIndex = new Map<string, number>();
    upperBusSources.forEach((srcId, i) => {
      upperBusY.set(srcId, UPPER_BUS_START_Y + i * BUS_TRACK_STEP);
      busTrackIndex.set(srcId, i);
    });
    const lowerBusY = new Map<string, number>();
    lowerBusSources.forEach((srcId, i) => {
      lowerBusY.set(srcId, LOWER_BUS_START_Y + i * BUS_TRACK_STEP);
      busTrackIndex.set(srcId, i);
    });
    const intraSkipY = new Map<string, number>();
    intraLoopBottomSkips.forEach((item, i) => {
      intraSkipY.set(`${item.srcId}->${item.fId}`, cardsBottomY + 15 + i * BUS_TRACK_STEP);
      busTrackIndex.set(item.srcId, i);
    });

    // Build dependency maps & modal details
    const upstreamNamesMap = new Map<string, string[]>();
    const downstreamNamesMap = new Map<string, string[]>();
    const pushUnique = (map: Map<string, string[]>, key: string, val: string) => {
      const list = map.get(key) ?? [];
      if (!list.includes(val)) list.push(val);
      map.set(key, list);
    };

    const directAdj = new Map<string, string[]>();
    const directRev = new Map<string, string[]>();
    const linkGraph = (a: string, b: string) => {
      directAdj.set(a, [...(directAdj.get(a) ?? []), b]);
      directRev.set(b, [...(directRev.get(b) ?? []), a]);
    };

    for (const f of this.formulas.values()) {
      const outs = [f.outputVarId, ...(f.extraOutputVarIds ?? [])];
      for (const inVarId of f.inputs) {
        const iv = this.vars.get(inVarId);
        if (!iv) continue;
        const dispIn = iv.aliasTo ?? iv.name;
        pushUnique(upstreamNamesMap, f.id, dispIn);
        linkGraph(inVarId, f.id);
        for (const outId of outs) {
          const ov = this.vars.get(outId);
          if (ov) {
            pushUnique(downstreamNamesMap, inVarId, ov.name);
            pushUnique(upstreamNamesMap, outId, dispIn);
          }
        }
      }
      for (const outId of outs) {
        const ov = this.vars.get(outId);
        if (ov) {
          pushUnique(downstreamNamesMap, f.id, ov.name);
          linkGraph(f.id, outId);
        }
      }
    }

    // Transitive upstream / downstream sets for 1-click highlighting
    const walkReach = (start: string, graph: Map<string, string[]>): Set<string> => {
      const visited = new Set<string>();
      const q = [...(graph.get(start) ?? [])];
      while (q.length) {
        const cur = q.shift()!;
        if (!visited.has(cur)) {
          visited.add(cur);
          for (const nxt of graph.get(cur) ?? []) q.push(nxt);
        }
      }
      return visited;
    };
    const allItemIds = [...this.vars.keys(), ...this.formulas.keys()];
    const upstreamOf = new Map<string, Set<string>>();
    const downstreamOf = new Map<string, Set<string>>();
    for (const itemId of allItemIds) {
      upstreamOf.set(itemId, walkReach(itemId, directRev));
      downstreamOf.set(itemId, walkReach(itemId, directAdj));
    }

    // Pre-allocate exact, non-overlapping X lanes in every vertical alley c:
    // Left half of alley c = signals exiting col (c - 1) (ordered top-to-bottom by source Y);
    // Right half of alley c = bus-drop signals entering col c (ordered by bus approach Y).
    const alleyLaneX = new Map<string, number>();
    for (let c = 1; c <= maxCol; c++) {
      const leftSrcs = [...(alleyLeftSources.get(c) ?? [])].sort(
        (a, b) => (nodePos.get(a)?.y ?? 0) - (nodePos.get(b)?.y ?? 0)
      );
      const rightDrops = [...(alleyRightDrops.get(c) ?? [])].sort((a, b) => {
        const yA = upperBusY.get(a) ?? lowerBusY.get(a) ?? (nodePos.get(a)?.y ?? 0);
        const yB = upperBusY.get(b) ?? lowerBusY.get(b) ?? (nodePos.get(b)?.y ?? 0);
        return yA - yB;
      });
      const base = alleyLeftX[c] + ALLEY_PAD;
      let laneIdx = 0;
      for (const srcId of leftSrcs) {
        alleyLaneX.set(`${c}::left::${srcId}`, base + laneIdx * LANE_STEP);
        laneIdx++;
      }
      for (const srcId of rightDrops) {
        alleyLaneX.set(`${c}::drop::${srcId}`, base + laneIdx * LANE_STEP);
        laneIdx++;
      }
    }

    // Conflict-free DSATUR graph coloring over variables so co-occurring wires ALWAYS have distinct colors
    const allVarIds = [...this.vars.keys()];
    const conflictWeight = new Map<string, Map<string, number>>();
    for (const vid of allVarIds) conflictWeight.set(vid, new Map());
    const addConflict = (a: string, b: string, w: number) => {
      if (a === b) return;
      const ma = conflictWeight.get(a)!;
      const mb = conflictWeight.get(b)!;
      ma.set(b, Math.max(ma.get(b) ?? 0, w));
      mb.set(a, Math.max(mb.get(a) ?? 0, w));
    };

    // 1) Hardest constraint (w=100): inputs feeding the same formula MUST have pairwise distinct colors
    for (const f of this.formulas.values()) {
      for (let i = 0; i < f.inputs.length; i++) {
        for (let j = i + 1; j < f.inputs.length; j++) {
          addConflict(f.inputs[i], f.inputs[j], 100);
        }
      }
      const outs = [f.outputVarId, ...(f.extraOutputVarIds ?? [])];
      for (let i = 0; i < outs.length; i++) {
        for (let j = i + 1; j < outs.length; j++) {
          addConflict(outs[i], outs[j], 80);
        }
      }
    }
    // 2) Strong constraint (w=30): wires sharing any vertical alley
    for (let c = 1; c <= maxCol; c++) {
      const inAlley = [
        ...(alleyLeftSources.get(c) ?? []),
        ...(alleyRightDrops.get(c) ?? []),
      ];
      for (let i = 0; i < inAlley.length; i++) {
        for (let j = i + 1; j < inAlley.length; j++) {
          addConflict(inAlley[i], inAlley[j], 30);
        }
      }
    }
    // 3) Medium constraint (w=12): wires sharing the upper or lower horizontal bus corridor
    for (const group of [upperBusSources, lowerBusSources]) {
      for (let i = 0; i < group.length; i++) {
        for (let j = i + 1; j < group.length; j++) {
          addConflict(group[i], group[j], 12);
        }
      }
    }
    // 4) Soft constraint (w=4): variables residing in the same column
    for (let i = 0; i < allVarIds.length; i++) {
      for (let j = i + 1; j < allVarIds.length; j++) {
        if (this.vars.get(allVarIds[i])!.col === this.vars.get(allVarIds[j])!.col) {
          addConflict(allVarIds[i], allVarIds[j], 4);
        }
      }
    }

    const varColorIdx = new Map<string, number>();
    const colorUsageCount = new Array<number>(SCHEMATIC_WIRE_PALETTE.length).fill(0);
    const uncolored = new Set<string>(allVarIds);
    while (uncolored.size > 0) {
      // Pick variable with highest hard-neighbor saturation, then highest total conflict weight
      let bestVar = '';
      let bestSat = -1;
      let bestDeg = -1;
      for (const vid of uncolored) {
        const usedNeighborColors = new Set<number>();
        let weightedDeg = 0;
        for (const [nb, w] of conflictWeight.get(vid)!) {
          weightedDeg += w;
          if (varColorIdx.has(nb) && w >= 30) {
            usedNeighborColors.add(varColorIdx.get(nb)!);
          }
        }
        if (
          usedNeighborColors.size > bestSat ||
          (usedNeighborColors.size === bestSat && weightedDeg > bestDeg)
        ) {
          bestVar = vid;
          bestSat = usedNeighborColors.size;
          bestDeg = weightedDeg;
        }
      }

      let bestColor = 0;
      let bestPenalty = Number.POSITIVE_INFINITY;
      for (let cIdx = 0; cIdx < SCHEMATIC_WIRE_PALETTE.length; cIdx++) {
        let penalty = colorUsageCount[cIdx] * 0.25;
        for (const [nb, w] of conflictWeight.get(bestVar)!) {
          if (varColorIdx.get(nb) === cIdx) {
            penalty += w >= 100 ? 1_000_000 : w * 10;
          }
        }
        if (penalty < bestPenalty) {
          bestPenalty = penalty;
          bestColor = cIdx;
        }
      }
      varColorIdx.set(bestVar, bestColor);
      colorUsageCount[bestColor]++;
      uncolored.delete(bestVar);
    }

    const getVarWireColor = (vid: string): string =>
      SCHEMATIC_WIRE_PALETTE[varColorIdx.get(vid) ?? 0];

    // Sort each formula's incoming ports from top to bottom by incoming approach Y!
    const formulaInPorts = new Map<string, string[]>();
    const formulaOutPorts = new Map<string, string[]>();
    const varInPorts = new Map<string, string[]>();
    const varOutPorts = new Map<string, string[]>();

    const edges: DsparkFlowEdge[] = [];
    const busLabeledXs = new Map<string, number[]>();
    const loopTargetFormulaMap = new Map<string, RawLoopDef>();
    for (const lp of this.loops) loopTargetFormulaMap.set(lp.toFormulaId, lp);

    for (const f of this.formulas.values()) {
      const fBox = nodePos.get(f.id)!;
      const sortedInputs = [...f.inputs].sort((a, b) => {
        const approachY = (srcId: string) => {
          const sv = this.vars.get(srcId)!;
          const sBox = nodePos.get(srcId)!;
          if (f.col > sv.col + 1) {
            if (intraSkipY.has(`${srcId}->${f.id}`)) return intraSkipY.get(`${srcId}->${f.id}`)!;
            if (upperBusY.has(srcId)) return upperBusY.get(srcId)!;
            if (lowerBusY.has(srcId)) return lowerBusY.get(srcId)!;
          }
          return sBox.y + sBox.height / 2;
        };
        return approachY(a) - approachY(b);
      });

      const hasLoopPort = loopTargetFormulaMap.has(f.id);
      const inPortIds = [
        ...(hasLoopPort ? ['in:loopback'] : []),
        ...sortedInputs.map((srcId) => `in:${srcId}`),
      ];
      formulaInPorts.set(f.id, inPortIds);

      sortedInputs.forEach((srcId, rawIdx) => {
        const pIdx = hasLoopPort ? rawIdx + 1 : rawIdx;
        const sv = this.vars.get(srcId)!;
        const sBox = nodePos.get(srcId)!;
        const wireColor = getVarWireColor(srcId);
        const outPortId = 'out:main';
        if (!(varOutPorts.get(srcId) ?? []).includes(outPortId)) {
          varOutPorts.set(srcId, [...(varOutPorts.get(srcId) ?? []), outPortId]);
        }

        const sx = sBox.x + sBox.width;
        const sy = sBox.y + sBox.height / 2;
        const tx = fBox.x;
        const ty = fBox.y + ((pIdx + 1) / (inPortIds.length + 1)) * fBox.height;

        let waypoints: Waypoint[] = [];
        let isBus = false;
        let busLabel: string | undefined;
        let busLabelPos: Waypoint | undefined;
        const busPills: BusPillAnchor[] = [];

        if (f.col === sv.col + 1) {
          // Clean adjacent-column Z-trace / shared vertical fan-out spine in the open alley
          const lx =
            alleyLaneX.get(`${f.col}::left::${srcId}`) ?? alleyLeftX[f.col] + ALLEY_PAD;
          waypoints = [
            { x: sx, y: sy },
            { x: lx, y: sy },
            { x: lx, y: ty },
            { x: tx, y: ty },
          ];
        } else {
          // Multi-column skip: route via dedicated non-crossing horizontal bus track!
          isBus = true;
          const skipKey = `${srcId}->${f.id}`;
          const trackY =
            intraSkipY.get(skipKey) ??
            upperBusY.get(srcId) ??
            lowerBusY.get(srcId) ??
            UPPER_BUS_START_Y;
          const riseX =
            alleyLaneX.get(`${sv.col + 1}::left::${srcId}`) ??
            alleyLeftX[sv.col + 1] + ALLEY_PAD;
          const dropX =
            alleyLaneX.get(`${f.col}::drop::${srcId}`) ??
            alleyLeftX[f.col] + alleyWidth[f.col] - ALLEY_PAD;
          waypoints = [
            { x: sx, y: sy },
            { x: riseX, y: sy },
            { x: riseX, y: trackY },
            { x: dropX, y: trackY },
            { x: dropX, y: ty },
            { x: tx, y: ty },
          ];

          const dispName = sv.aliasTo ?? sv.name;
          const prevXs = busLabeledXs.get(srcId) ?? [];
          const trackStagger = ((busTrackIndex.get(srcId) ?? 0) % 3) * 54;
          const spanPx = dropX - riseX;

          if (prevXs.length === 0 && spanPx > 72) {
            const firstX = Math.min(
              dropX - 36,
              riseX + Math.min(72 + trackStagger, spanPx * 0.42)
            );
            prevXs.push(firstX);
            busPills.push({ text: dispName, x: firstX, y: trackY });
          }
          // Repeat a color-matched bus pill only on ultra-long cross-canvas buses (>1.5 viewports)
          if (
            spanPx > 2200 &&
            prevXs.every((px) => Math.abs(dropX - 110 - px) > 1800)
          ) {
            const nearDropX = Math.max(riseX + 120, dropX - (76 + trackStagger * 0.6));
            prevXs.push(nearDropX);
            busPills.push({ text: dispName, x: nearDropX, y: trackY });
          }
          busLabeledXs.set(srcId, prevXs);

          if (busPills.length > 0) {
            busLabel = busPills[0].text;
            busLabelPos = { x: busPills[0].x, y: busPills[0].y };
          }
        }

        edges.push({
          id: `e:${srcId}->${f.id}`,
          type: 'dsparkEdge',
          source: srcId,
          target: f.id,
          sourceHandle: outPortId,
          targetHandle: `in:${srcId}`,
          markerEnd: {
            type: MarkerType.ArrowClosed,
            color: wireColor,
            width: 14,
            height: 14,
          },
          style: {
            stroke: wireColor,
            strokeWidth: 1.75,
            strokeDasharray: isBus ? '6 3.5' : undefined,
          },
          data: {
            waypoints,
            wireColor,
            isBus,
            busLabel,
            busLabelPos,
            busPills: busPills.length > 0 ? busPills : undefined,
            sourceVarId: srcId,
            targetNodeId: f.id,
          },
        });
      });

      // Assignment output wire(s): Formula ====> Output Variable (colored consistently with Output Variable!)
      const allOuts = [f.outputVarId, ...(f.extraOutputVarIds ?? [])];
      const fOutPortIds = allOuts.map((oid) => `out:${oid}`);
      formulaOutPorts.set(f.id, fOutPortIds);

      allOuts.forEach((outId, oIdx) => {
        const oBox = nodePos.get(outId)!;
        const assignColor = getVarWireColor(outId);
        varInPorts.set(outId, ['in:assign']);
        const sx = fBox.x + fBox.width;
        const sy =
          allOuts.length === 1
            ? oBox.y + oBox.height / 2
            : fBox.y + ((oIdx + 1) / (allOuts.length + 1)) * fBox.height;
        const tx = oBox.x;
        const ty = oBox.y + oBox.height / 2;
        const midX = (sx + tx) / 2;
        const waypoints: Waypoint[] =
          Math.abs(sy - ty) < 2
            ? [
                { x: sx, y: ty },
                { x: tx, y: ty },
              ]
            : [
                { x: sx, y: sy },
                { x: midX, y: sy },
                { x: midX, y: ty },
                { x: tx, y: ty },
              ];

        edges.push({
          id: `assign:${f.id}->${outId}`,
          type: 'dsparkEdge',
          source: f.id,
          target: outId,
          sourceHandle: `out:${outId}`,
          targetHandle: 'in:assign',
          markerEnd: {
            type: MarkerType.ArrowClosed,
            color: assignColor,
            width: 15,
            height: 15,
          },
          style: {
            stroke: assignColor,
            strokeWidth: 2,
          },
          data: {
            waypoints,
            wireColor: assignColor,
            isAssignment: true,
            sourceVarId: f.id,
            targetNodeId: outId,
          },
        });
      });
    }

    // Build Nodes: 1) Top Stage Ovals, 2) Loop Frames + Loop-Back Edges, 3) Var Cards & Formula Cards
    const nodes: DsparkFlowNode[] = [];
    const details = new Map<string, DsparkModalDetail>();

    // 1. Stretched Top Stadium Ovals (matching Image 1!)
    for (const st of this.stages) {
      const left = colX[st.startCol] - 10;
      const right = colX[st.endCol] + colW[st.endCol] + 10;
      nodes.push({
        id: `oval:${st.id}`,
        type: 'stageOval',
        position: { x: left, y: OVAL_Y },
        width: right - left,
        height: OVAL_H,
        style: { width: right - left, height: OVAL_H },
        draggable: false,
        selectable: false,
        zIndex: 1,
        data: {
          kind: 'stageOval',
          title: st.title,
          tone: st.tone,
          guideHeight: LOOP_BOTTOM_Y - (OVAL_Y + OVAL_H),
        },
      });
    }

    // 2. Outer ×5 / ×7 Loop Frames & Dedicated Non-Crossing Top Feedback Arcs
    this.loops.forEach((lp, lpIdx) => {
      const left = colX[lp.startCol] - 22;
      const right = colX[lp.endCol] + colW[lp.endCol] + 22;
      const frameTop = CARDS_TOP_Y - 44;
      const frameHeight = LOOP_BOTTOM_Y - frameTop;

      nodes.push({
        id: `loop:${lp.id}`,
        type: 'loopFrame',
        position: { x: left, y: frameTop },
        width: right - left,
        height: frameHeight,
        style: { width: right - left, height: frameHeight },
        draggable: false,
        selectable: false,
        zIndex: 0,
        data: {
          kind: 'loopFrame',
          badge: lp.badge,
          subtitleLatex: lp.subtitleLatex,
          tone: lp.tone,
        },
      });

      const fromBox = nodePos.get(lp.fromVarId);
      const toBox = nodePos.get(lp.toFormulaId);
      if (fromBox && toBox) {
        const outPort = 'out:main';
        if (!(varOutPorts.get(lp.fromVarId) ?? []).includes(outPort)) {
          varOutPorts.set(lp.fromVarId, [...(varOutPorts.get(lp.fromVarId) ?? []), outPort]);
        }
        const toInPorts = formulaInPorts.get(lp.toFormulaId) ?? ['in:loopback'];
        const sx = fromBox.x + fromBox.width;
        const sy = fromBox.y + fromBox.height / 2;
        const tx = toBox.x;
        const ty = toBox.y + (1 / (toInPorts.length + 1)) * toBox.height;
        const loopTopY = frameTop + 17 + lpIdx * 2;

        edges.push({
          id: `loopback:${lp.id}`,
          type: 'dsparkEdge',
          source: lp.fromVarId,
          target: lp.toFormulaId,
          sourceHandle: outPort,
          targetHandle: 'in:loopback',
          markerEnd: {
            type: MarkerType.ArrowClosed,
            color: '#c87b20',
            width: 15,
            height: 15,
          },
          style: {
            stroke: '#c87b20',
            strokeWidth: 1.75,
            strokeDasharray: '6 4',
          },
          data: {
            waypoints: [
              { x: sx, y: sy },
              { x: right - 9, y: sy },
              { x: right - 9, y: loopTopY },
              { x: left + 10, y: loopTopY },
              { x: left + 10, y: ty },
              { x: tx, y: ty },
            ],
            wireColor: '#c87b20',
            isLoopBack: true,
            busLabel: lp.loopLabelLatex,
            busLabelPos: { x: (left + right) / 2, y: loopTopY },
            sourceVarId: lp.fromVarId,
            targetNodeId: lp.toFormulaId,
          },
        });
      }
    });

    // 3. Emit Variable Cards
    for (const v of this.vars.values()) {
      const box = nodePos.get(v.id)!;
      const st = this.stageForCol(v.col);
      const shapeLatex = formatShapeLatex(v.axes, v.scalarLatex);
      const aliasShapeLatex = v.aliasAxes ? formatShapeLatex(v.aliasAxes) : undefined;
      const detail: DsparkModalDetail = {
        id: v.id,
        kind: 'variable',
        stageTitle: st.title,
        stageTone: st.tone,
        name: v.name,
        aliasTo: v.aliasTo,
        shapeLatex,
        axes: v.aliasAxes ?? v.axes,
        summary: v.summary,
        sourceFile: v.sourceFile,
        sourceSymbol: v.sourceSymbol,
        upstreamNames: upstreamNamesMap.get(v.id) ?? [],
        downstreamNames: downstreamNamesMap.get(v.id) ?? [],
      };
      details.set(v.id, detail);

      nodes.push({
        id: v.id,
        type: 'varCard',
        position: { x: box.x, y: box.y },
        width: box.width,
        height: box.height,
        style: { width: box.width, height: box.height },
        draggable: false,
        selectable: false,
        zIndex: 3,
        data: {
          kind: 'varCard',
          id: v.id,
          name: v.name,
          aliasTo: v.aliasTo,
          aliasShapeLatex,
          nextRoundTag: v.nextRoundTag,
          shapeLatex,
          isWeight: v.isWeight,
          inPorts: varInPorts.get(v.id) ?? [],
          outPorts: varOutPorts.get(v.id) ?? [],
          trace: 'none',
          detail,
        },
      });
    }

    // 4. Emit Divided Pure-Math Formula Cards
    for (const f of this.formulas.values()) {
      const box = nodePos.get(f.id)!;
      const st = this.stageForCol(f.col);
      const outVar = this.vars.get(f.outputVarId)!;
      const shapeLatex = formatShapeLatex(outVar.axes, outVar.scalarLatex);
      const detail: DsparkModalDetail = {
        id: f.id,
        kind: 'formula',
        stageTitle: st.title,
        stageTone: st.tone,
        name: `计算 → ${outVar.name}`,
        shapeLatex,
        axes: outVar.axes,
        summary: f.summary,
        upperMathLatex: f.upperLatex,
        lowerParamLatex: f.lowerLatex,
        sourceFile: f.sourceFile,
        sourceSymbol: f.sourceSymbol,
        upstreamNames: upstreamNamesMap.get(f.id) ?? [],
        downstreamNames: downstreamNamesMap.get(f.id) ?? [],
      };
      details.set(f.id, detail);

      nodes.push({
        id: f.id,
        type: 'formulaCard',
        position: { x: box.x, y: box.y },
        width: box.width,
        height: box.height,
        style: { width: box.width, height: box.height },
        draggable: false,
        selectable: false,
        zIndex: 3,
        data: {
          kind: 'formulaCard',
          id: f.id,
          upperLatex: f.upperLatex,
          lowerLatex: f.lowerLatex,
          inPorts: formulaInPorts.get(f.id) ?? [],
          outPorts: formulaOutPorts.get(f.id) ?? [],
          trace: 'none',
          detail,
        },
      });
    }

    return {
      id,
      mode,
      nodes,
      edges,
      details,
      upstreamOf,
      downstreamOf,
      bounds: { width: totalCanvasWidth, height: totalCanvasHeight },
    };
  }
}

// ============================================================================
// 4. DSpark Inference 13-Column Pure-Math Left-to-Right Schematic
// ============================================================================

export function buildDsparkInferenceSchematic(
  presetId: 'qwen3-14b' | 'qwen3-8b' = 'qwen3-14b'
): DsparkSchematicModel {
  const preset: DsparkModelPreset = DSPARK_MODEL_PRESETS[presetId];
  const D = preset.hiddenSize;
  const Hq = preset.numAttentionHeads;
  const Hkv = preset.numKeyValueHeads;
  const dh = preset.headDim;
  const I = preset.intermediateSize;
  const V = preset.vocabSize;
  const r = preset.markovRank;
  const K = preset.targetLayerIds.length;
  const gRatio = Hq / Hkv;
  const layersStr = preset.targetLayerIds.join(', ');

  // Concrete representative runtime lengths
  const B = 1;
  const P = 8;      // Past verified draft KV tokens
  const Tc = 4;     // Newly verified Target context tokens
  const G = 7;      // Draft block slots
  const Scat = Tc + G;     // 11
  const Sfull = P + Scat;  // 19
  const Pnext = P + Tc;    // 12
  const mVal = 5;          // Confident prefix length
  const Mver = mVal + 1;   // 6
  const aVal = 3;          // Accepted draft prefix
  const tauVal = aVal + 1; // 4

  const sb = new SchematicBuilder();

  // Top Stretched Mechanism Ovals (Strictly Monotonic Left-to-Right Columns 0..22)
  sb.addStage('s_in', '输入与历史缓存', 'blue', 0, 0);
  sb.addStage('s_prep', '草稿序列拼装 & 母线线性降维', 'amber', 1, 1);
  sb.addStage('s_emb', '词嵌入查表 & 母线 RMSNorm', 'teal', 2, 2);
  sb.addStage('s_ln1', 'RMSNorm', 'teal', 3, 3);
  sb.addStage('s_qkv', '双源 Q / K / V 投影 & QK-Norm', 'purple', 4, 4);
  sb.addStage('s_rope', 'RoPE 旋转位置编码', 'purple', 5, 5);
  sb.addStage('s_attn', 'GQA 双向注意力 & 残差', 'indigo', 6, 7);
  sb.addStage('s_ln2', 'RMSNorm', 'teal', 8, 8);
  sb.addStage('s_mlp', 'SwiGLU 门控前馈 & 残差', 'green', 9, 10);
  sb.addStage('s_post', '缓存切分 & 冻结 LM Head', 'amber', 11, 12);
  sb.addStage('s_markov', 'VanillaMarkov 低秩递推采样', 'purple', 13, 15);
  sb.addStage('s_conf', 'AcceptRatePredictor 置信度截断', 'green', 16, 18);
  sb.addStage('s_verify', 'Target 并行核验、残差采样 & 下轮交接', 'blue', 19, 22);

  // Column 0: Initial Inputs, History KV Cache & Shared Frozen Weights
  const vXstart = sb.addVar({
    id: 'inf/x_start',
    col: 0,
    row: 0,
    name: 'x_start',
    axes: [ax('b', B, '批大小'), ax('t', 1, '末尾已确认锚点槽')],
    summary: '当前已确认生成序列末尾的最后一个真实 token 编号 output_ids[:, start]，既是本轮草稿块的第 0 槽起点，也是 VanillaMarkov 第 0 步的初始前驱词。',
    sourceFile: 'deepspec/eval/dspark/evaluator.py',
    sourceSymbol: 'output_ids[:, start]',
  });

  const vWE = sb.addVar({
    id: 'inf/W_E',
    col: 0,
    row: 1,
    name: 'W_E',
    isWeight: true,
    axes: [ax('v', V, '词表大小'), ax('i', D, '隐藏维 D')],
    summary: '直接共享 Target 大模型冻结的词嵌入矩阵 embed_tokens.weight（requires_grad=False），推理与训练均无需额外交替副本。',
    sourceFile: 'deepspec/modeling/dspark/qwen3/modeling.py',
    sourceSymbol: 'self.embed_tokens.weight',
  });

  const vHctx = sb.addVar({
    id: 'inf/H_ctx',
    col: 0,
    row: 2,
    name: 'H_ctx',
    axes: [ax('b', B, '批大小'), ax('s', Tc, '上轮新增确认词数 T_c'), ax('i', K * D, '5层拼接维 5D')],
    summary: `从 Target 大模型前向结果中抽取第 {${layersStr}} 共 5 个中间层的隐藏状态沿通道轴拼接而成；首轮为 Prompt 全长，后续每轮仅传入刚确认的 τ 个增量位置。`,
    sourceFile: 'deepspec/eval/dspark/draft_ops.py',
    sourceSymbol: 'extract_context_feature',
  });

  const vPos = sb.addVar({
    id: 'inf/pos_ids',
    col: 0,
    row: 3,
    name: 'pos_ids',
    axes: [ax('b', B, '批大小'), ax('s', Sfull, '历史P + 新增T_c + 草稿G')],
    summary: `覆盖历史缓存 P=${P}、本轮新增上下文 T_c=${Tc} 与当前草稿块 G=${G} 的连续绝对词位置序列 p_0..p_${Sfull - 1}，供 RoPE 计算旋转角。`,
    sourceFile: 'deepspec/eval/dspark/evaluator.py',
    sourceSymbol: 'draft_position_ids',
  });

  const vKpast = sb.addVar({
    id: 'inf/K_past',
    col: 0,
    row: 4,
    name: 'K_past',
    axes: [ax('b', B, '批大小'), ax('s', P, '历史已确认长度 P'), ax('h', Hkv, 'KV 头数'), ax('i', dh, '每头通道 d_h')],
    summary: '草稿模型 5 层各自独立维护的已确认上文 Key 缓存（上一轮 5 层跑完经 crop 裁除了未验证草稿噪声，故只含干净真实上文）。',
    sourceFile: 'deepspec/eval/dspark/evaluator.py',
    sourceSymbol: 'past_key_values_draft.key_cache[l]',
  });

  const vVpast = sb.addVar({
    id: 'inf/V_past',
    col: 0,
    row: 5,
    name: 'V_past',
    axes: [ax('b', B, '批大小'), ax('s', P, '历史已确认长度 P'), ax('h', Hkv, 'KV 头数'), ax('i', dh, '每头通道 d_h')],
    summary: '草稿模型 5 层各自独立维护的已确认上文 Value 缓存。',
    sourceFile: 'deepspec/eval/dspark/evaluator.py',
    sourceSymbol: 'past_key_values_draft.value_cache[l]',
  });

  const vWlm = sb.addVar({
    id: 'inf/W_lm',
    col: 0,
    row: 6,
    name: 'W_lm',
    isWeight: true,
    axes: [ax('i', D, '隐藏维 D'), ax('v', V, '词表大小')],
    summary: '共享冻结的 Target 输出词表投影矩阵 lm_head.weight，既用于草稿主干一次性并行算出 7 槽基底词表分数 Z_base，也用于 Target 并行核验。',
    sourceFile: 'deepspec/modeling/dspark/qwen3/modeling.py',
    sourceSymbol: 'target_model.lm_head.weight',
  });

  // Column 1: Step 1 of Plan B — Draft 7-Slot Token Sequence Assembly ([1,1] -> [1,7]) & Context Linear Projection
  const vIdraft = sb.addVar({
    id: 'inf/I_draft',
    col: 1,
    row: 0,
    name: 'I_draft',
    axes: [ax('b', B, '批大小'), ax('t', G, '锚点1 + 掩码6 = 7槽')],
    summary: `本轮送入草稿主干的 7 槽 token 编号序列：第 0 槽放已知末尾锚点词 x_start，后 6 个待预测槽位统一填入模型固定掩码常数 c_mask = ${preset.maskTokenId}。`,
    sourceFile: 'deepspec/eval/dspark/evaluator.py',
    sourceSymbol: 'draft_input_ids',
  });
  sb.addFormula({
    id: 'inf/f_idraft',
    col: 1,
    row: 0,
    inputs: [vXstart],
    outputVarId: vIdraft,
    upperLatex: `\\big[x_{\\mathrm{start}},\\;c_{\\mathrm{mask}},\\;c_{\\mathrm{mask}},\\;c_{\\mathrm{mask}},\\;c_{\\mathrm{mask}},\\;c_{\\mathrm{mask}},\\;c_{\\mathrm{mask}}\\big]`,
    lowerLatex: `c_{\\mathrm{mask}} = ${preset.maskTokenId}\\;(\\text{固定掩码词 ID})`,
    widthHint: 386,
    summary: `将 1 个锚点词编号 x_start 与 6 个固定掩码词编号 c_mask=${preset.maskTokenId} 沿序列维拼成长度为 7 的草稿输入编号序列 I_draft。`,
    sourceFile: 'deepspec/eval/dspark/evaluator.py',
    sourceSymbol: 'draft_input_ids = [x_start, mask_token_id * 6]',
  });

  const vCraw = sb.addVar({
    id: 'inf/C_raw',
    col: 1,
    row: 1,
    name: 'C_raw',
    axes: [ax('b', B, '批大小'), ax('s', Tc, '新增上下文词数 T_c'), ax('i', D, '隐藏维 D')],
    summary: '用可训练线性矩阵 W_fc 将 5 层拼接的 5D 维 Target 特征一次性压缩回单层隐藏宽度 D。',
    sourceFile: 'deepspec/modeling/dspark/qwen3/modeling.py',
    sourceSymbol: 'self.fc(target_hidden_states)',
  });
  sb.addFormula({
    id: 'inf/f_fc',
    col: 1,
    row: 1,
    inputs: [vHctx],
    outputVarId: vCraw,
    upperLatex: `H_{\\mathrm{ctx}}\\,W_{\\mathrm{fc}}`,
    lowerLatex: `W_{\\mathrm{fc}}\\in\\mathbb{R}^{${K * D}\\times ${D}}`,
    widthHint: 248,
    summary: '跨深度线性融合投影：无偏置矩阵乘法将 5×D 通道降维至 D 通道。',
    sourceFile: 'deepspec/modeling/dspark/qwen3/modeling.py',
    sourceSymbol: 'self.fc',
  });

  // Column 2: Step 2 of Plan B — Frozen Token Embedding Lookup ([1,7] -> [1,7,5120]) & Context Bus RMSNorm
  const vXn = sb.addVar({
    id: 'inf/X_noise',
    col: 2,
    row: 0,
    name: 'X_noise',
    aliasTo: 'h_in',
    axes: [ax('b', B, '批大小'), ax('t', G, '草稿块 7 槽'), ax('i', D, '隐藏维 D')],
    summary: '用 7 槽草稿编号序列 I_draft 查共享冻结词嵌入表 W_E 得到的初始草稿隐藏流；进入 ×5 循环时直接作为第 0 层输入 h_in。',
    sourceFile: 'deepspec/eval/dspark/evaluator.py',
    sourceSymbol: 'noise_embedding',
  });
  sb.addFormula({
    id: 'inf/f_embed',
    col: 2,
    row: 0,
    inputs: [vIdraft, vWE],
    outputVarId: vXn,
    upperLatex: `W_E\\big[I_{\\mathrm{draft},t},\\,:\\big]`,
    lowerLatex: `t\\in\\{0,1,2,3,4,5,6\\}`,
    widthHint: 264,
    summary: '按 I_draft 的 7 个词编号依次从冻结词嵌入矩阵 W_E 中取出对应的 7 行 D 维向量。',
    sourceFile: 'deepspec/eval/dspark/evaluator.py',
    sourceSymbol: 'model.embed_tokens(draft_input_ids)',
  });

  const vCtarget = sb.addVar({
    id: 'inf/C_target',
    col: 2,
    row: 1,
    name: 'C_target',
    axes: [ax('b', B, '批大小'), ax('s', Tc, '新增上下文词数 T_c'), ax('i', D, '隐藏维 D')],
    summary: '经 hidden_norm 归一化后的只读上下文融合母线。全轮只在层外算 1 次，随后原封不动共享喂给全部 5 层解码层的双源 K 与 V 投影。',
    sourceFile: 'deepspec/modeling/dspark/qwen3/modeling.py',
    sourceSymbol: 'target_hidden_states (fused bus)',
  });
  sb.addFormula({
    id: 'inf/f_fcnorm',
    col: 2,
    row: 1,
    inputs: [vCraw],
    outputVarId: vCtarget,
    upperLatex: `\\frac{C_{\\mathrm{raw}}}{\\sqrt{\\frac{1}{${D}}\\sum_{i=1}^{${D}} C_{\\mathrm{raw},i}^2 + \\varepsilon}}\\odot\\gamma_{\\mathrm{fc}}`,
    lowerLatex: `\\varepsilon = 10^{-6},\\quad \\gamma_{\\mathrm{fc}}\\in\\mathbb{R}^{${D}}`,
    widthHint: 318,
    heightHint: 132,
    summary: '对降维后的上下文特征沿最后一维求均方根并乘可学习通道增益 γ_fc，稳定跨层特征尺度。',
    sourceFile: 'deepspec/modeling/dspark/qwen3/modeling.py',
    sourceSymbol: 'self.hidden_norm',
  });

  // ==================== [LOOP x5: Columns 3..10] ====================
  // Column 3: Layer Input RMSNorm
  const vHnorm = sb.addVar({
    id: 'inf/h_norm',
    col: 3,
    row: 0,
    name: 'h_norm',
    axes: [ax('b', B, '批大小'), ax('t', G, '草稿块 7 槽'), ax('i', D, '隐藏维 D')],
    summary: '第 l 层草稿输入隐藏态 h_in 经 input_layernorm 归一化后的特征，同时送往本层草稿 Q 投影与双源 K/V 投影。',
    sourceFile: 'deepspec/modeling/dspark/qwen3/modeling.py',
    sourceSymbol: 'self.input_layernorm(hidden_states)',
  });
  sb.addFormula({
    id: 'inf/f_ln1',
    col: 3,
    row: 0,
    inputs: [vXn],
    outputVarId: vHnorm,
    upperLatex: `\\frac{h_{\\mathrm{in}}}{\\sqrt{\\frac{1}{${D}}\\sum_{i=1}^{${D}} h_{\\mathrm{in},i}^2 + \\varepsilon}}\\odot\\gamma_{\\mathrm{in}}^{(l)}`,
    lowerLatex: `\\varepsilon = 10^{-6},\\quad \\gamma_{\\mathrm{in}}^{(l)}\\in\\mathbb{R}^{${D}}`,
    widthHint: 314,
    heightHint: 132,
    summary: '第 l 层注意力前 RMSNorm 通道归一化（仅作用于 7 个草稿位置）。',
    sourceFile: 'deepspec/modeling/dspark/qwen3/modeling.py',
    sourceSymbol: 'Qwen3RMSNorm.forward',
  });

  // Column 4: Draft-Only Q + Dual-Source K/V Concatenation & Head RMSNorm
  const vQnorm = sb.addVar({
    id: 'inf/Q_norm',
    col: 4,
    row: 0,
    name: 'Q_norm',
    axes: [ax('b', B, '批大小'), ax('t', G, '仅草稿 7 槽'), ax('h', Hq, '查询头数 H_q'), ax('i', dh, '每头通道 d_h')],
    summary: '仅由 7 个草稿槽投影分出 40 个查询头，并在每个头内部（128 维）做完 Q-RMSNorm 后的查询张量；上下文 C_target 绝不产生 Query。',
    sourceFile: 'deepspec/modeling/dspark/qwen3/modeling.py',
    sourceSymbol: 'self.q_norm(self.q_proj(hidden_states))',
  });
  sb.addFormula({
    id: 'inf/f_q',
    col: 4,
    row: 0,
    inputs: [vHnorm],
    outputVarId: vQnorm,
    upperLatex: `\\frac{q_{t,h}}{\\sqrt{\\frac{1}{${dh}}\\sum_{i=1}^{${dh}} q_{t,h,i}^2 + \\varepsilon}}\\odot\\gamma_q^{(l)}`,
    lowerLatex: `q_{t,h} = h_{\\mathrm{norm},t}\\,W_{Q,h}^{(l)},\\; W_{Q,h}^{(l)}\\in\\mathbb{R}^{${D}\\times ${dh}},\\; \\gamma_q^{(l)}\\in\\mathbb{R}^{${dh}},\\; \\varepsilon=10^{-6}`,
    widthHint: 432,
    heightHint: 138,
    summary: '线性投影分出 H_q 个查询头后，在每头 128 维上执行 Q-RMSNorm。',
    sourceFile: 'deepspec/modeling/dspark/qwen3/modeling.py',
    sourceSymbol: 'q_proj + q_norm',
  });

  const vKnorm = sb.addVar({
    id: 'inf/K_norm',
    col: 4,
    row: 1,
    name: 'K_norm',
    axes: [ax('b', B, '批大小'), ax('s', Scat, '新增上下文4 + 草稿7'), ax('h', Hkv, 'KV 头数 H_kv'), ax('i', dh, '每头通道 d_h')],
    summary: '只读上下文母线 C_target（4 词）与当前层草稿流 h_norm（7 槽）共用同一组 W_K 投影并沿词位置轴拼接成 11 个位置，再完成头内 K-RMSNorm。',
    sourceFile: 'deepspec/modeling/dspark/qwen3/modeling.py',
    sourceSymbol: 'self.k_norm(torch.cat([k_ctx, k_draft], dim=1))',
  });
  sb.addFormula({
    id: 'inf/f_k',
    col: 4,
    row: 1,
    inputs: [vCtarget, vHnorm],
    outputVarId: vKnorm,
    upperLatex: `\\frac{k_{s,h}}{\\sqrt{\\frac{1}{${dh}}\\sum_{i=1}^{${dh}} k_{s,h,i}^2 + \\varepsilon}}\\odot\\gamma_k^{(l)}`,
    lowerLatex: `k_h = [C_{\\mathrm{target}} W_{K,h}^{(l)}\\,\\|\\,h_{\\mathrm{norm}} W_{K,h}^{(l)}],\\; W_{K,h}^{(l)}\\in\\mathbb{R}^{${D}\\times ${dh}},\\; \\gamma_k^{(l)}\\in\\mathbb{R}^{${dh}},\\; \\varepsilon=10^{-6}`,
    widthHint: 454,
    heightHint: 138,
    summary: '双源 Key 投影、序列维拼接（4+7=11）与每头 128 维 K-RMSNorm。',
    sourceFile: 'deepspec/modeling/dspark/qwen3/modeling.py',
    sourceSymbol: 'k_proj + torch.cat + k_norm',
  });

  const vVfull = sb.addVar({
    id: 'inf/V_full',
    col: 4,
    row: 2,
    name: 'V_full',
    axes: [ax('b', B, '批大小'), ax('s', Sfull, '历史8 + 上下文4 + 草稿7'), ax('h', Hkv, 'KV 头数 H_kv'), ax('i', dh, '每头通道 d_h')],
    summary: '本层历史已确认缓存 V_past（8 词）与本轮双源投影拼接的 Value（4+7=11 词）拼成完整 19 词 Value 张量（Value 无需归一化与旋转）。',
    sourceFile: 'deepspec/modeling/dspark/qwen3/modeling.py',
    sourceSymbol: 'past_key_values.update (value_states)',
  });
  sb.addFormula({
    id: 'inf/f_v',
    col: 4,
    row: 2,
    inputs: [vVpast, vCtarget, vHnorm],
    outputVarId: vVfull,
    upperLatex: `\\Big[V_{\\mathrm{past},h}\\;\\Big\\|\\;C_{\\mathrm{target}} W_{V,h}^{(l)}\\;\\Big\\|\\;h_{\\mathrm{norm}} W_{V,h}^{(l)}\\Big]`,
    lowerLatex: `W_{V,h}^{(l)}\\in\\mathbb{R}^{${D}\\times ${dh}},\\; h\\in[0,${Hkv - 1}],\\; ${P}+${Tc}+${G}=${Sfull}`,
    widthHint: 398,
    heightHint: 124,
    summary: '双源 Value 投影后直接与本层历史 Value 缓存沿序列轴拼接。',
    sourceFile: 'deepspec/modeling/dspark/qwen3/modeling.py',
    sourceSymbol: 'v_proj + torch.cat + cache.update',
  });

  // Column 5: RoPE (Tail-sliced [-7:] for Q, Newly added 11 positions for K + concat K_past)
  const vQrot = sb.addVar({
    id: 'inf/Q_rot',
    col: 5,
    row: 0,
    name: 'Q_rot',
    axes: [ax('b', B, '批大小'), ax('t', G, '仅草稿 7 槽'), ax('h', Hq, '查询头数 H_q'), ax('i', dh, '每头通道 d_h')],
    summary: '完成尾部切片旋转位置编码的草稿查询张量：因 Q_norm 只有 7 个草稿槽，故仅切取 pos_ids 末尾 12..18 共 7 个绝对位置角度进行前后半通道成对旋转。',
    sourceFile: 'deepspec/modeling/dspark/qwen3/modeling.py',
    sourceSymbol: 'apply_dspark_rotary_pos_emb (q_embed)',
  });
  sb.addFormula({
    id: 'inf/f_qrope',
    col: 5,
    row: 0,
    inputs: [vPos, vQnorm],
    outputVarId: vQrot,
    upperLatex: `\\begin{cases} Q_{\\mathrm{norm},t,h,i}\\cos\\theta_{t,i} - Q_{\\mathrm{norm},t,h,i+64}\\sin\\theta_{t,i}, & 0\\le i < 64 \\\\ Q_{\\mathrm{norm},t,h,i}\\cos\\theta_{t,i-64} + Q_{\\mathrm{norm},t,h,i-64}\\sin\\theta_{t,i-64}, & 64\\le i < 128 \\end{cases}`,
    lowerLatex: `\\theta_{t,j} = \\mathrm{pos\\_ids}_{12+t}\\cdot 1000000^{-2j/128},\\quad t\\in[0,6]`,
    widthHint: 472,
    heightHint: 148,
    summary: 'apply_dspark_rotary_pos_emb 核心细节：仅取 pos_ids 末尾 7 位旋转 Q_norm，确保草稿词与全长 Key 的绝对位置严格对齐。',
    sourceFile: 'deepspec/modeling/dspark/qwen3/modeling.py',
    sourceSymbol: 'apply_dspark_rotary_pos_emb',
  });

  const vKfull = sb.addVar({
    id: 'inf/K_full',
    col: 5,
    row: 1,
    name: 'K_full',
    axes: [ax('b', B, '批大小'), ax('s', Sfull, '历史8 + 上下文4 + 草稿7'), ax('h', Hkv, 'KV 头数 H_kv'), ax('i', dh, '每头通道 d_h')],
    summary: '本轮新增 11 个位置（4 个上下文 + 7 个草稿）的 K_norm 完成旋转位置编码后，与历史已旋转缓存 K_past（8 词）沿位置轴拼成的完整 19 词 Key 张量。',
    sourceFile: 'deepspec/modeling/dspark/qwen3/modeling.py',
    sourceSymbol: 'past_key_values.update (key_states)',
  });
  sb.addFormula({
    id: 'inf/f_krope',
    col: 5,
    row: 1,
    inputs: [vPos, vKpast, vKnorm],
    outputVarId: vKfull,
    upperLatex: `\\big[K_{\\mathrm{past}}\\;\\big\\|\\;K_{\\mathrm{rot}}\\big]`,
    lowerLatex: `\\begin{aligned} K_{\\mathrm{rot},s,h,j} &= K_{\\mathrm{norm},s,h,j}\\cos\\phi_{s,j}-K_{\\mathrm{norm},s,h,j+64}\\sin\\phi_{s,j} \\\\ \\phi_{s,j} &= \\mathrm{pos\\_ids}_{8+s}\\cdot 1000000^{-2j/128},\\; s\\in[0,10],\\; j\\in[0,63] \\end{aligned}`,
    widthHint: 432,
    heightHint: 146,
    summary: '对新增 11 个位置的 K_norm 按 pos_ids[8..18] 成对旋转得 K_rot（后半通道 j+64 同上），再拼到历史 K_past 之后得到 19 个位置。',
    sourceFile: 'deepspec/modeling/dspark/qwen3/modeling.py',
    sourceSymbol: 'apply_dspark_rotary_pos_emb + cache.update',
  });

  // Column 6 & 7: GQA Bidirectional Attention (Softmax -> Weighted Sum + o_proj + Residual 1)
  const vAprobs = sb.addVar({
    id: 'inf/A_probs',
    col: 6,
    row: 0,
    name: 'A_probs',
    axes: [ax('b', B, '批大小'), ax('h', Hq, '查询头数 H_q'), ax('t', G, '草稿查询 7 槽'), ax('s', Sfull, '全部键值 19 位')],
    summary: '40 个查询头下，7 个草稿槽对全部 19 个键值位置（8 历史 + 4 新增上下文 + 7 当前草稿块内双向互看，is_causal=False）的归一化注意力权重矩阵。',
    sourceFile: 'deepspec/modeling/dspark/qwen3/modeling.py',
    sourceSymbol: 'attn_weights (is_causal=False)',
  });
  sb.addFormula({
    id: 'inf/f_softmax',
    col: 6,
    row: 0,
    inputs: [vQrot, vKfull],
    outputVarId: vAprobs,
    upperLatex: `\\frac{e^{L_{h,t,s}}}{\\sum_{s'=0}^{${Sfull - 1}} e^{L_{h,t,s'}}}`,
    lowerLatex: `L_{h,t,s} = \\frac{1}{\\sqrt{${dh}}}\\sum_{i=1}^{${dh}} Q_{\\mathrm{rot},t,h,i}\\,K_{\\mathrm{full},s,\\lfloor h/${gRatio}\\rfloor,i}`,
    widthHint: 368,
    heightHint: 146,
    summary: '每 5 个 Q 头共享 1 个 KV 头计算缩放点积分数 L_{h,t,s}（置于横线下方定义），再沿全部 19 个键值位置做指数归一化。',
    sourceFile: 'deepspec/modeling/dspark/qwen3/modeling.py',
    sourceSymbol: 'eager_attention_forward / sdpa',
  });

  const vHattn = sb.addVar({
    id: 'inf/H_attn',
    col: 7,
    row: 0,
    name: 'H_attn',
    axes: [ax('b', B, '批大小'), ax('t', G, '草稿块 7 槽'), ax('i', D, '隐藏维 D')],
    summary: '按注意力权重汇聚双源 Value、合并 40 个头乘 W_O 投影回隐藏维后，与本层入口 h_in 完成第一次残差相加得到的中间隐藏态。',
    sourceFile: 'deepspec/modeling/dspark/qwen3/modeling.py',
    sourceSymbol: 'residual + self_attn(...)',
  });
  sb.addFormula({
    id: 'inf/f_res1',
    col: 7,
    row: 0,
    inputs: [vAprobs, vVfull, vXn],
    outputVarId: vHattn,
    upperLatex: `h_{\\mathrm{in},t} + \\sum_{h=0}^{${Hq - 1}} O_{t,h}\\,W_{O,h}^{(l)}`,
    lowerLatex: `O_{t,h,i} = \\sum_{s=0}^{${Sfull - 1}} A_{\\mathrm{probs},h,t,s}\\,V_{\\mathrm{full},s,\\lfloor h/${gRatio}\\rfloor,i},\\; W_{O,h}^{(l)}\\in\\mathbb{R}^{${dh}\\times ${D}}`,
    widthHint: 424,
    heightHint: 142,
    summary: '先按 A_probs 对 V_full 加权求和得每头输出 O_{t,h,i}，按头乘输出切片矩阵 W_{O,h} 求和后加上残差支路 h_in。',
    sourceFile: 'deepspec/modeling/dspark/qwen3/modeling.py',
    sourceSymbol: 'o_proj + residual',
  });

  // Column 8: Post-Attention RMSNorm
  const vAnorm = sb.addVar({
    id: 'inf/a_norm',
    col: 8,
    row: 0,
    name: 'a_norm',
    axes: [ax('b', B, '批大小'), ax('t', G, '草稿块 7 槽'), ax('i', D, '隐藏维 D')],
    summary: '进入前馈网络前的通道 RMSNorm 归一化输出（仅含 7 个草稿槽位）。',
    sourceFile: 'deepspec/modeling/dspark/qwen3/modeling.py',
    sourceSymbol: 'self.post_attention_layernorm',
  });
  sb.addFormula({
    id: 'inf/f_ln2',
    col: 8,
    row: 0,
    inputs: [vHattn],
    outputVarId: vAnorm,
    upperLatex: `\\frac{H_{\\mathrm{attn}}}{\\sqrt{\\frac{1}{${D}}\\sum_{i=1}^{${D}} H_{\\mathrm{attn},i}^2 + \\varepsilon}}\\odot\\gamma_{\\mathrm{post}}^{(l)}`,
    lowerLatex: `\\varepsilon = 10^{-6},\\quad \\gamma_{\\mathrm{post}}^{(l)}\\in\\mathbb{R}^{${D}}`,
    widthHint: 320,
    heightHint: 132,
    summary: '前馈子层前的 RMSNorm 归一化。',
    sourceFile: 'deepspec/modeling/dspark/qwen3/modeling.py',
    sourceSymbol: 'post_attention_layernorm',
  });

  // Column 9 & 10: Draft-Only SwiGLU & Second Residual (Exiting Loop x5 as H_5!)
  const vGmid = sb.addVar({
    id: 'inf/G_mid',
    col: 9,
    row: 0,
    name: 'G_mid',
    axes: [ax('b', B, '批大小'), ax('t', G, '仅草稿 7 槽'), ax('i', I, '前馈中间维 I')],
    summary: `SwiGLU 门控升维与逐元素相乘后的 ${I} 维中间激活态。注意长上下文 C_target 完全不进入前馈层，计算开销仅正比于 7 个草稿槽！`,
    sourceFile: 'deepspec/modeling/dspark/qwen3/modeling.py',
    sourceSymbol: 'act_fn(gate_proj(x)) * up_proj(x)',
  });
  sb.addFormula({
    id: 'inf/f_swiglu',
    col: 9,
    row: 0,
    inputs: [vAnorm],
    outputVarId: vGmid,
    upperLatex: `\\frac{g}{1 + e^{-g}}\\odot u`,
    lowerLatex: `g = a_{\\mathrm{norm}} W_{\\mathrm{gate}}^{(l)},\\; u = a_{\\mathrm{norm}} W_{\\mathrm{up}}^{(l)},\\; W_{\\mathrm{gate}}^{(l)},W_{\\mathrm{up}}^{(l)}\\in\\mathbb{R}^{${D}\\times ${I}}`,
    widthHint: 416,
    heightHint: 132,
    summary: '将 SiLU 展开为初等指数分式 g/(1+e^{-g})，与线性升维支路 u 逐元素相乘。',
    sourceFile: 'deepspec/modeling/dspark/qwen3/modeling.py',
    sourceSymbol: 'Qwen3MLP (gate * up)',
  });

  const vHout = sb.addVar({
    id: 'inf/h_out',
    col: 10,
    row: 0,
    name: 'h_out',
    aliasTo: 'H_5',
    axes: [ax('b', B, '批大小'), ax('t', G, '草稿块 7 槽'), ax('i', D, '隐藏维 D')],
    summary: '前馈降维并与 H_attn 相加后的第 l 层输出 h_out；当 l < 4 时沿循环顶线回传给下一层的 h_in，满 5 层（l = 4）后直接改名为 H_5 流出循环框。',
    sourceFile: 'deepspec/modeling/dspark/qwen3/modeling.py',
    sourceSymbol: 'Qwen3DSparkDecoderLayer return',
  });
  sb.addFormula({
    id: 'inf/f_res2',
    col: 10,
    row: 0,
    inputs: [vGmid, vHattn],
    outputVarId: vHout,
    upperLatex: `H_{\\mathrm{attn}} + G_{\\mathrm{mid}}\\,W_{\\mathrm{down}}^{(l)}`,
    lowerLatex: `W_{\\mathrm{down}}^{(l)}\\in\\mathbb{R}^{${I}\\times ${D}}`,
    widthHint: 280,
    summary: '通过 W_down 从中间维投影回 D 维，并加上注意力残差态 H_attn。',
    sourceFile: 'deepspec/modeling/dspark/qwen3/modeling.py',
    sourceSymbol: 'down_proj + residual',
  });

  sb.addLoop({
    id: 'decoder_x5',
    badge: '×5',
    subtitleLatex: 'l = 0,\\,1,\\,2,\\,3,\\,4\\;(\\text{每层独立权重 } W^{(l)})',
    tone: 'purple',
    startCol: 3,
    endCol: 10,
    fromVarId: vHout,
    toFormulaId: 'inf/f_ln1',
    loopLabelLatex: 'l = 0..3 \\;\\text{回传下一层 } h_{\\mathrm{in}}',
  });

  // ==================== [POST-LOOP COLUMN 11] ====================
  const vKVnext = sb.addVar({
    id: 'inf/KV_next',
    col: 11,
    row: 0,
    name: 'KV_next',
    nextRoundTag: '↪ 下轮 K_past, V_past',
    axes: [ax('b', B, '批大小'), ax('s', Pnext, '保留已确认位置 12'), ax('h', Hkv, 'KV 头数'), ax('i', dh, '每头通道')],
    summary: '5 层主干刚跑完立刻执行 past_key_values_draft.crop(start=12)，把本轮末尾 7 个未经验证的草稿噪声 KV 当场切掉丢弃，只保留前 12 位干净上文供下一轮复用。',
    sourceFile: 'deepspec/eval/dspark/draft_ops.py',
    sourceSymbol: 'past_key_values_draft.crop(start)',
  });
  sb.addFormula({
    id: 'inf/f_crop_draft',
    col: 11,
    row: 0,
    inputs: [vKfull, vVfull],
    outputVarId: vKVnext,
    upperLatex: `K_{\\mathrm{full}}[:,\\,0:${Pnext},\\,:,:],\\quad V_{\\mathrm{full}}[:,\\,0:${Pnext},\\,:,:]`,
    lowerLatex: `${Sfull} = ${Pnext}\\;(\\text{保留已确认}) + ${G}\\;(\\text{裁除草稿槽})`,
    widthHint: 344,
    summary: '按位置轴切片保留前 start=12 个已确认位置，彻底防止草稿噪声污染后续轮次缓存。',
    sourceFile: 'deepspec/eval/dspark/draft_ops.py',
    sourceSymbol: 'DynamicCache.crop(start)',
  });

  const vHblock = sb.addVar({
    id: 'inf/H_block',
    col: 11,
    row: 1,
    name: 'H_block',
    axes: [ax('b', B, '批大小'), ax('t', G, '草稿块 7 槽'), ax('i', D, '隐藏维 D')],
    summary: '5 层双流主干输出经最终 self.norm 归一化后的草稿语义表示；一路在下方乘冻结 W_lm 得基底词表分数，另一路扇出给置信度头预测通过率。',
    sourceFile: 'deepspec/modeling/dspark/qwen3/modeling.py',
    sourceSymbol: 'self.norm(hidden_states)',
  });
  sb.addFormula({
    id: 'inf/f_final_norm',
    col: 11,
    row: 1,
    inputs: [vHout],
    outputVarId: vHblock,
    upperLatex: `\\frac{H_5}{\\sqrt{\\frac{1}{${D}}\\sum_{i=1}^{${D}} H_{5,i}^2 + \\varepsilon}}\\odot\\gamma_{\\mathrm{final}}`,
    lowerLatex: `\\varepsilon = 10^{-6},\\quad \\gamma_{\\mathrm{final}}\\in\\mathbb{R}^{${D}}`,
    widthHint: 318,
    heightHint: 132,
    summary: '主干末尾 RMSNorm 归一化。',
    sourceFile: 'deepspec/modeling/dspark/qwen3/modeling.py',
    sourceSymbol: 'Qwen3DSparkModel.norm',
  });

  const vZbase = sb.addVar({
    id: 'inf/Z_base',
    col: 12,
    row: 0,
    name: 'Z_base',
    axes: [ax('b', B, '批大小'), ax('t', G, '草稿块 7 槽'), ax('v', V, '词表大小 V')],
    summary: '7 个草稿槽位一次性并行乘共享冻结输出头 W_lm 得到的无条件基底词表分数（后续 7 步 Markov 循环无需重跑主干或大矩阵乘，直接按槽切片相加）。',
    sourceFile: 'deepspec/eval/dspark/draft_ops.py',
    sourceSymbol: 'base_draft_logits',
  });
  sb.addFormula({
    id: 'inf/f_zbase',
    col: 12,
    row: 0,
    inputs: [vHblock, vWlm],
    outputVarId: vZbase,
    upperLatex: `H_{\\mathrm{block}}\\,W_{\\mathrm{lm}}`,
    lowerLatex: `V = ${V}`,
    widthHint: 230,
    summary: '并行基底词表线性投影。',
    sourceFile: 'deepspec/eval/dspark/draft_ops.py',
    sourceSymbol: 'model.compute_logits',
  });

  // ==================== [LOOP x7: Columns 13..15 VanillaMarkov] ====================
  const vEk = sb.addVar({
    id: 'inf/e_k',
    col: 13,
    row: 0,
    name: 'e_k',
    aliasTo: 'E_prev',
    aliasAxes: [ax('b', B, '批大小'), ax('t', G, '7 步堆叠'), ax('j', r, '低秩维 r')],
    axes: [ax('b', B, '批大小'), ax('t', 1, '当前第 k 步'), ax('j', r, '低秩维 r')],
    summary: `第 k 步前驱词（k=0 为 x_start，k>0 为上一步刚采出的 x_{k-1}）在低秩表 W_1 中的 ${r} 维嵌入向量；7 步完成后沿位置轴堆叠为 E_prev [1, 7, ${r}] 复用于置信度头。`,
    sourceFile: 'deepspec/modeling/dspark/markov_head.py',
    sourceSymbol: 'prev_emb = self.markov_w1(prev_token_ids)',
  });
  sb.addFormula({
    id: 'inf/f_w1',
    col: 13,
    row: 0,
    inputs: [vXstart],
    outputVarId: vEk,
    upperLatex: `W_1\\big[\\tilde{x}_k,\\,:\\big]`,
    lowerLatex: `\\tilde{x}_0 = x_{\\mathrm{start}},\\; \\tilde{x}_k = x_{k-1}\\;(k\\ge 1),\\; W_1\\in\\mathbb{R}^{${V}\\times ${r}}`,
    widthHint: 368,
    summary: 'O(1) 查表读取前驱词的 256 维低秩语法表示。',
    sourceFile: 'deepspec/modeling/dspark/markov_head.py',
    sourceSymbol: 'self.markov_w1',
  });

  const vQk = sb.addVar({
    id: 'inf/q_k',
    col: 14,
    row: 0,
    name: 'q_k',
    aliasTo: 'Q_draft',
    aliasAxes: [ax('b', B, '批大小'), ax('t', G, '7 步堆叠'), ax('v', V, '词表大小 V')],
    axes: [ax('b', B, '批大小'), ax('t', 1, '当前第 k 步'), ax('v', V, '词表大小 V')],
    summary: '第 k 槽基底分数叠加前驱词低秩转移偏置 e_k·W_2 并做温度指数归一化后的草稿预测分布；7 步堆叠为 Q_draft [1, 7, 151936] 供后续拒绝采样比对。',
    sourceFile: 'deepspec/modeling/dspark/markov_head.py',
    sourceSymbol: 'step_probs',
  });
  sb.addFormula({
    id: 'inf/f_w2',
    col: 14,
    row: 0,
    inputs: [vEk, vZbase],
    outputVarId: vQk,
    upperLatex: `\\frac{e^{z_{k,v}/T}}{\\sum_{v'=1}^{${V}} e^{z_{k,v'}/T}}`,
    lowerLatex: `z_k = Z_{\\mathrm{base}}[:,k,:] + e_k W_2,\\; W_2\\in\\mathbb{R}^{${r}\\times ${V}},\\; T=1.0`,
    widthHint: 392,
    heightHint: 138,
    summary: '把相邻词转移偏置 e_k·W_2 叠加到第 k 槽基底分数上并按温度 T 归一化，消除纯并行解码的词间语法断层。',
    sourceFile: 'deepspec/modeling/dspark/markov_head.py',
    sourceSymbol: 'base_logits[:, step_idx] + markov_w2(prev_emb)',
  });

  const vXk = sb.addVar({
    id: 'inf/x_draft',
    col: 15,
    row: 0,
    name: 'x_k',
    aliasTo: 'x_draft',
    aliasAxes: [ax('b', B, '批大小'), ax('t', G, '7 步堆叠草稿序列')],
    axes: [ax('b', B, '批大小'), ax('t', 1, '当前第 k 步采样词')],
    summary: '单步从 q_k 采样得到当前草稿词 x_k 并立即回传作为第 k+1 步的前驱词；7 步循环结束归集为长度为 7 的候选草稿序列 x_draft [1, 7]。',
    sourceFile: 'deepspec/modeling/dspark/markov_head.py',
    sourceSymbol: 'sample_block_tokens',
  });
  sb.addFormula({
    id: 'inf/f_sample_k',
    col: 15,
    row: 0,
    inputs: [vQk],
    outputVarId: vXk,
    upperLatex: `\\begin{cases} \\arg\\max_v q_{k,v}, & T = 0 \\\\ v \\sim q_k, & T > 0 \\end{cases}`,
    lowerLatex: `T:\\text{采样温度};\\; k\\in[0,6] \\longrightarrow x_{\\mathrm{draft}}=[x_0,\\dots,x_6]`,
    widthHint: 332,
    heightHint: 136,
    summary: '贪心（T=0）或按分布随机采样（T>0）当前槽草稿词，7 步依次递推。',
    sourceFile: 'deepspec/utils/sampling.py',
    sourceSymbol: 'sample_tokens',
  });

  sb.addLoop({
    id: 'markov_x7',
    badge: '×7',
    subtitleLatex: 'k = 0,\\dots,6\\;(\\text{共享 } W_1, W_2)',
    tone: 'purple',
    startCol: 13,
    endCol: 15,
    fromVarId: vXk,
    toFormulaId: 'inf/f_w1',
    loopLabelLatex: 'k = 0..5 \\;\\text{回传 } x_k \\to \\tilde{x}_{k+1}',
  });

  // ==================== [COLUMNS 16..18: AcceptRatePredictor & Truncation] ====================
  const vCprobs = sb.addVar({
    id: 'inf/c_probs',
    col: 16,
    row: 0,
    name: 'c_probs',
    axes: [ax('b', B, '批大小'), ax('t', G, '草稿块 7 槽')],
    summary: 'AcceptRatePredictor 预测出的 7 个草稿槽各自被 Target 接受的预期单步存活概率（介于 0 到 1 之间）。',
    sourceFile: 'deepspec/eval/dspark/draft_ops.py',
    sourceSymbol: 'confidence_probs',
  });
  sb.addFormula({
    id: 'inf/f_conf',
    col: 16,
    row: 0,
    inputs: [vHblock, vEk],
    outputVarId: vCprobs,
    upperLatex: `\\frac{1}{1 + e^{-(F w_c + b_c)}}`,
    lowerLatex: `F = [H_{\\mathrm{block}}\\,\\|\\,E_{\\mathrm{prev}}],\\; w_c\\in\\mathbb{R}^{${D + r}\\times 1},\\; b_c\\in\\mathbb{R}^{1}`,
    widthHint: 364,
    heightHint: 130,
    summary: '沿通道轴拼接主干隐藏态（5120 维）与前驱词低秩嵌入（256 维）得 5376 维特征 F，线性打分后过 Sigmoid。',
    sourceFile: 'deepspec/modeling/dspark/common.py',
    sourceSymbol: 'AcceptRatePredictor.forward',
  });

  const vM = sb.addVar({
    id: 'inf/m_len',
    col: 17,
    row: 0,
    name: 'm',
    axes: [],
    scalarLatex: `\\text{标量} = ${mVal}`,
    summary: '动态高置信前缀长度 m：从第 0 槽起扫描 c_probs，遇到第一个低于阈值 τ_thr 的槽位即停止，砍掉后面高熵无效尾部以节省 Target 验证算力。',
    sourceFile: 'deepspec/eval/dspark/draft_ops.py',
    sourceSymbol: '_confident_prefix_length',
  });
  sb.addFormula({
    id: 'inf/f_mlen',
    col: 17,
    row: 0,
    inputs: [vCprobs],
    outputVarId: vM,
    upperLatex: `\\min\\!\\Big(\\{k\\in[0,6] : c_{\\mathrm{probs},k} < \\tau_{\\mathrm{thr}}\\}\\cup\\{7\\}\\Big)`,
    lowerLatex: `\\tau_{\\mathrm{thr}} = 0.40 \\quad (\\text{示例得 } m = ${mVal})`,
    widthHint: 356,
    summary: '计算送入 Target 核验的有效草稿前缀长度 m ∈ [0, 7]。',
    sourceFile: 'deepspec/eval/dspark/draft_ops.py',
    sourceSymbol: '_confident_prefix_length',
  });

  const vIverify = sb.addVar({
    id: 'inf/I_verify',
    col: 18,
    row: 0,
    name: 'I_verify',
    axes: [ax('b', B, '批大小'), ax('t', `m\\!+\\!1=${Mver}`, '锚点1 + 保留草稿m')],
    summary: `最终送入 Target 大模型单次并行前向核验的输入序列：由起点锚点词 x_start 与截断保留的前 m=${mVal} 个候选草稿词拼成（总长 m+1=${Mver}）。`,
    sourceFile: 'deepspec/eval/dspark/draft_ops.py',
    sourceSymbol: 'proposal.verify_input_ids',
  });
  sb.addFormula({
    id: 'inf/f_iverify',
    col: 18,
    row: 0,
    inputs: [vXstart, vXk, vM],
    outputVarId: vIverify,
    upperLatex: `\\big[x_{\\mathrm{start}},\\; x_{\\mathrm{draft}}[:,\\,0:m]\\big]`,
    lowerLatex: `7 = ${mVal}\\;(\\text{保留送检}) + ${7 - mVal}\\;(\\text{截断丢弃})`,
    widthHint: 312,
    summary: '按标量 m 切取草稿序列前缀并在头部拼回真实锚点词。',
    sourceFile: 'deepspec/eval/dspark/draft_ops.py',
    sourceSymbol: 'build_dspark_proposal',
  });

  // ==================== [COLUMNS 19..22: Target Verification, Residual Resampling & Handover] ====================
  const vPtarget = sb.addVar({
    id: 'inf/P_target',
    col: 19,
    row: 0,
    name: 'P_target',
    axes: [ax('b', B, '批大小'), ax('t', Mver, '核验窗口长度 m+1'), ax('v', V, '词表大小 V')],
    summary: '冻结 Target 大模型对 I_verify 仅做 1 次并行前向并乘 W_lm 归一化后得到的真实目标词表分布：前 m 位依次核验 x_draft[0..m-1]，最后 1 位提供全通过时的免费 Bonus 词分布！',
    sourceFile: 'deepspec/eval/base_evaluator.py',
    sourceSymbol: 'target_probs',
  });
  const vHver = sb.addVar({
    id: 'inf/H_ver',
    col: 19,
    row: 1,
    name: 'H_ver',
    axes: [ax('b', B, '批大小'), ax('t', Mver, '核验窗口长度 m+1'), ax('i', K * D, '5层拼接维 5D')],
    summary: `同一次 Target 并行核验前向中顺带抽出的第 {${layersStr}} 共 5 层隐藏态拼接张量，切取前 τ 位即可零额外开销作为下一轮的 H_ctx！`,
    sourceFile: 'deepspec/eval/base_evaluator.py',
    sourceSymbol: 'verified_target_hidden',
  });
  sb.addFormula({
    id: 'inf/f_target_fwd',
    col: 19,
    row: 0,
    inputs: [vIverify, vWlm],
    outputVarId: vPtarget,
    extraOutputVarIds: [vHver],
    upperLatex: `\\frac{e^{Z_{\\mathrm{tgt},v}/T}}{\\sum_{v'=1}^{${V}} e^{Z_{\\mathrm{tgt},v'}/T}}`,
    lowerLatex: `\\begin{aligned} H_{\\mathrm{tgt}}^{(1..${preset.numTargetLayers})} &= \\mathrm{Target}(I_{\\mathrm{verify}}),\\; Z_{\\mathrm{tgt}} = H_{\\mathrm{tgt}}^{(${preset.numTargetLayers})} W_{\\mathrm{lm}},\\; T=1.0 \\\\ H_{\\mathrm{ver}} &= \\big[${preset.targetLayerIds.map((lid) => `H_{\\mathrm{tgt}}^{(${lid})}`).join('\\,\\|\\,')}\\big] \\end{aligned}`,
    widthHint: 416,
    heightHint: 162,
    summary: 'Target 单次并行前向输入 I_verify，同时产出真实核验概率分布 P_target 与 5 层拼接上下文特征 H_ver。',
    sourceFile: 'deepspec/eval/base_evaluator.py',
    sourceSymbol: 'target_model(verify_input_ids, output_hidden_states=True)',
  });

  const vAlen = sb.addVar({
    id: 'inf/a_len',
    col: 20,
    row: 0,
    name: 'a',
    axes: [],
    scalarLatex: `\\text{标量} = ${aVal}`,
    summary: '无损拒绝采样连续接受的草稿词个数 a ∈ [0, m]：按 p_tgt/q_draft 比值判定，一旦某一位被拒绝，其后草稿全部作废（cumprod 截断）。',
    sourceFile: 'deepspec/eval/base_evaluator.py',
    sourceSymbol: 'accepted_draft_tokens',
  });
  sb.addFormula({
    id: 'inf/f_accept',
    col: 20,
    row: 0,
    inputs: [vPtarget, vQk, vXk, vM],
    outputVarId: vAlen,
    upperLatex: `\\sum_{k=0}^{m-1}\\prod_{j=0}^{k}\\mathbb{I}\\big[u_j < \\alpha_j\\big]`,
    lowerLatex: `\\alpha_j = \\min\\!\\Big(1,\\,\\frac{P_{\\mathrm{target},j,\\,x_{\\mathrm{draft},j}}}{Q_{\\mathrm{draft},j,\\,x_{\\mathrm{draft},j}}}\\Big),\\;\\; u_j\\sim\\mathcal{U}(0,1)`,
    widthHint: 392,
    heightHint: 142,
    summary: '重要性比值拒绝采样前缀累乘求和，得出连续通过的草稿词长度 a。',
    sourceFile: 'deepspec/eval/base_evaluator.py',
    sourceSymbol: 'verify_draft_tokens (accept_prefix_mask)',
  });

  // Column 21: Piecewise Residual Resampling & Next-Round Slice Handover
  const vXstar = sb.addVar({
    id: 'inf/x_star',
    col: 21,
    row: 0,
    name: 'x_star',
    nextRoundTag: '↪ 下轮 x_start',
    axes: [ax('b', B, '批大小'), ax('t', 1, '纠偏词 / 免费Bonus词')],
    summary: '当 a < m（中途分歧拒绝）时从残差分布 norm(max(0, P_a - Q_a)) 重采样出的无损纠偏词；当 a = m（全部通过）时直接从末位 P_m 采出的免费 Bonus 词。它同时成为下一轮的新锚点 x_start！',
    sourceFile: 'deepspec/utils/sampling.py',
    sourceSymbol: 'sample_residual / sample_from_probs',
  });
  sb.addFormula({
    id: 'inf/f_residual',
    col: 21,
    row: 0,
    inputs: [vPtarget, vQk, vAlen, vM],
    outputVarId: vXstar,
    upperLatex: `v \\sim \\begin{cases} \\displaystyle \\frac{\\Delta_{a,v}}{\\sum_{v'=1}^{${V}} \\Delta_{a,v'}}, & a < m \\\\[10pt] P_{\\mathrm{target},m,v}, & a = m \\end{cases}`,
    lowerLatex: `\\Delta_{a,v} = \\max\\!\\big(0,\\,P_{\\mathrm{target},a,v} - Q_{\\mathrm{draft},a,v}\\big)`,
    widthHint: 396,
    heightHint: 162,
    summary: '分段无损采样定理：补偿被拒绝处 Target 高于 Draft 的概率质量并采出 x_star，严格保证最终输出分布与纯 Target 解码 100% 一致。',
    sourceFile: 'deepspec/utils/sampling.py',
    sourceSymbol: 'sample_residual',
  });

  const vHctxNext = sb.addVar({
    id: 'inf/H_ctx_next',
    col: 21,
    row: 1,
    name: 'H_ctx_next',
    nextRoundTag: '↪ 下轮 H_ctx',
    axes: [ax('b', B, '批大小'), ax('s', `\\tau=${tauVal}`, '已确认增量词数'), ax('i', K * D, '5层拼接维 5D')],
    summary: `从核验段 5 层特征 H_ver [1, ${Mver}, ${K * D}] 中按 τ=${tauVal} 切出前 ${tauVal} 个已确认位置直接交接给下一轮作为 H_ctx（同时 TargetCache 同步 crop 掉尾部 ${Mver - tauVal} 个被拒位置）。`,
    sourceFile: 'deepspec/eval/dspark/evaluator.py',
    sourceSymbol: 'verified_target_hidden[:, :tau, :]',
  });
  sb.addFormula({
    id: 'inf/f_hnext',
    col: 21,
    row: 1,
    inputs: [vHver, vAlen],
    outputVarId: vHctxNext,
    upperLatex: `H_{\\mathrm{ver}}[:,\\,0:a+1,\\,:]`,
    lowerLatex: `${Mver} = ${tauVal}\\;(\\text{交接下轮}) + ${Mver - tauVal}\\;(\\text{连同 TargetCache 裁除})`,
    widthHint: 348,
    summary: '按真实确认步长 τ=a+1 切分保留有效上下文特征并回退 Target 端多余 KV 缓存。',
    sourceFile: 'deepspec/eval/base_evaluator.py',
    sourceSymbol: 'past_key_values_target.crop(start + tau)',
  });

  // Column 22: Committed Output Sequence
  const vYcommit = sb.addVar({
    id: 'inf/y_committed',
    col: 22,
    row: 0,
    name: 'y_committed',
    axes: [ax('b', B, '批大小'), ax('t', `\\tau=${tauVal}`, '本轮正式推进词数 a+1')],
    summary: `本轮投机解码正式确认写入生成序列的 τ = a + 1 = ${tauVal} 个真实 token（由前 a=${aVal} 个通过验证的草稿词拼上纠偏/Bonus 词 x_star 组成，单轮最多可推进 8 个词）。`,
    sourceFile: 'deepspec/eval/base_evaluator.py',
    sourceSymbol: 'committed_tokens',
  });
  sb.addFormula({
    id: 'inf/f_commit',
    col: 22,
    row: 0,
    inputs: [vXstar, vXk, vAlen],
    outputVarId: vYcommit,
    upperLatex: `\\big[x_{\\mathrm{draft}}[:,\\,0:a],\\; x_{\\mathrm{star}}\\big]`,
    lowerLatex: `\\tau = a + 1 = ${tauVal}`,
    widthHint: 296,
    summary: '拼接通过前缀与新采出的 x_star，完成本轮输出提交。',
    sourceFile: 'deepspec/eval/base_evaluator.py',
    sourceSymbol: 'output_ids[:, start+1 : start+1+tau]',
  });

  return sb.compile(`dspark-lr-inf-${presetId}`, 'inference');
}

// ============================================================================
// 5. DSpark Training Left-to-Right Pure-Math Schematic
// ============================================================================

export function buildDsparkTrainingSchematic(
  presetId: 'qwen3-14b' | 'qwen3-8b' = 'qwen3-14b'
): DsparkSchematicModel {
  const preset: DsparkModelPreset = DSPARK_MODEL_PRESETS[presetId];
  const D = preset.hiddenSize;
  const Hq = preset.numAttentionHeads;
  const Hkv = preset.numKeyValueHeads;
  const dh = preset.headDim;
  const I = preset.intermediateSize;
  const V = preset.vocabSize;
  const r = preset.markovRank;
  const K = preset.targetLayerIds.length;
  const gRatio = Hq / Hkv;
  const layersStr = preset.targetLayerIds.join(', ');

  const B = 2;
  const S = 16;
  const N = 4;
  const G = 7;
  const Q = N * G;   // 28
  const KV = S + Q;  // 44

  const sb = new SchematicBuilder();

  sb.addStage('t_in', '离线样本与共享冻结权重', 'blue', 0, 0);
  sb.addStage('t_prep', '锚点采样、草稿序列拼装 & 块稀疏掩码', 'amber', 1, 2);
  sb.addStage('t_bus', '词嵌入查表 & 母线降维归一化', 'teal', 3, 3);
  sb.addStage('t_ln1', 'RMSNorm', 'teal', 4, 4);
  sb.addStage('t_qkv', '双源 Q / K / V 投影 & QK-Norm', 'purple', 5, 5);
  sb.addStage('t_rope', 'RoPE 旋转位置编码', 'purple', 6, 6);
  sb.addStage('t_attn', 'FlexAttention 稀疏注意力 & 残差', 'indigo', 7, 8);
  sb.addStage('t_ln2', 'RMSNorm', 'teal', 9, 9);
  sb.addStage('t_mlp', 'SwiGLU 门控前馈 & 残差', 'green', 10, 11);
  sb.addStage('t_reshape', '末尾 RMSNorm & 四维重塑', 'amber', 12, 12);
  sb.addStage('t_heads', '教师分布还原 / Markov 偏置 / 置信度头', 'purple', 13, 13);
  sb.addStage('t_loss', '位置衰减掩码 & 自蒸馏混合损失', 'rose', 14, 15);

  // Col 0: Offline cached dataset tensors & shared frozen weights
  const vIds = sb.addVar({
    id: 'trn/input_ids',
    col: 0,
    row: 0,
    name: 'input_ids',
    axes: [ax('b', B, '批大小 B'), ax('s', S, '序列长度 S')],
    summary: '由 Target 模型自生成（On-Policy）并经对话解析器切分对齐的完整训练样本 token 编号序列。',
    sourceFile: 'scripts/data/prepare_target_cache.py',
    sourceSymbol: 'input_ids',
  });
  const vLossMask = sb.addVar({
    id: 'trn/loss_mask',
    col: 0,
    row: 1,
    name: 'loss_mask',
    axes: [ax('b', B, '批大小 B'), ax('s', S, '序列长度 S')],
    summary: 'Assistant 回复区间掩码（回复词置 1，Prompt 与 User 轮次置 0），控制合法锚点采样与有效损失区间。',
    sourceFile: 'deepspec/data/parser.py',
    sourceSymbol: 'loss_mask',
  });
  const vHctx = sb.addVar({
    id: 'trn/H_ctx',
    col: 0,
    row: 2,
    name: 'H_ctx',
    axes: [ax('b', B, '批大小 B'), ax('s', S, '序列长度 S'), ax('i', K * D, '5层拼接维 5D')],
    summary: `离线无梯度抽取并保存于 mmap 缓存中的 Target 第 {${layersStr}} 层拼接特征（禁用最末层以保留跨深度特征尺度）。`,
    sourceFile: 'scripts/data/prepare_target_cache.py',
    sourceSymbol: 'target_hidden_states',
  });
  const vHlast = sb.addVar({
    id: 'trn/H_last',
    col: 0,
    row: 3,
    name: 'H_last',
    axes: [ax('b', B, '批大小 B'), ax('s', S, '序列长度 S'), ax('i', D, '隐藏维 D')],
    summary: '离线保存的 Target 第 40 层归一化末层隐藏态（训练时现场乘冻结 W_lm 还原教师概率分布，节省约 30 倍磁盘空间）。',
    sourceFile: 'scripts/data/prepare_target_cache.py',
    sourceSymbol: 'target_last_hidden_states',
  });
  const vPos = sb.addVar({
    id: 'trn/pos_ids',
    col: 0,
    row: 4,
    name: 'pos_ids',
    axes: [ax('b', B, '批大小 B'), ax('s', KV, '原序列S + 展平草稿N×7')],
    summary: `前 S=${S} 位为原序列位置 0..15，后 N×7=${Q} 位按各采样锚点起点 a_n 排列为 (a_n+0..a_n+6)。`,
    sourceFile: 'deepspec/modeling/dspark/common.py',
    sourceSymbol: 'position_ids',
  });
  const vWE = sb.addVar({
    id: 'trn/W_E',
    col: 0,
    row: 5,
    name: 'W_E',
    isWeight: true,
    axes: [ax('v', V, '词表大小'), ax('i', D, '隐藏维 D')],
    summary: '共享冻结 Target 词嵌入表（requires_grad=False）。',
    sourceFile: 'deepspec/modeling/dspark/qwen3/modeling.py',
    sourceSymbol: 'self.embed_tokens.weight',
  });
  const vWlm = sb.addVar({
    id: 'trn/W_lm',
    col: 0,
    row: 6,
    name: 'W_lm',
    isWeight: true,
    axes: [ax('i', D, '隐藏维 D'), ax('v', V, '词表大小')],
    summary: '共享冻结 Target 输出头权重（requires_grad=False），同时用于还原教师分布 P_target 与计算草稿基底分数。',
    sourceFile: 'deepspec/modeling/dspark/qwen3/modeling.py',
    sourceSymbol: 'self.lm_head.weight',
  });

  // Col 1: Anchor sampling, Plan B Draft Token Sequence Assembly ([2,16]->[2,28]), FlexAttention mask
  const vAnchors = sb.addVar({
    id: 'trn/anchors',
    col: 1,
    row: 0,
    name: 'anchors',
    axes: [ax('b', B, '批大小 B'), ax('n', N, '采样锚点数 N')],
    summary: '在每条样本的合法 Assistant 区间内无放回随机采样出的 N 个草稿块起点索引（生产默认单样本并行训练 N=512 个锚点块）。',
    sourceFile: 'deepspec/modeling/dspark/common.py',
    sourceSymbol: 'sample_anchor_positions',
  });
  sb.addFormula({
    id: 'trn/f_anchors',
    col: 1,
    row: 0,
    inputs: [vLossMask],
    outputVarId: vAnchors,
    upperLatex: `\\mathcal{U}_{N}\\!\\Big(\\{s < ${S - 1} : \\mathrm{loss\\_mask}_{b,s}\\cdot\\mathrm{loss\\_mask}_{b,s+1} = 1\\}\\Big)`,
    lowerLatex: `\\mathcal{U}_{N}:\\;\\text{无放回均匀采样 } N=${N}\\;(\\text{生产 } N=512),\\; b\\in[0,${B - 1}]`,
    widthHint: 432,
    summary: '要求锚点自身与紧邻下一位均属于有效回复词（loss_mask=1），确保每个锚点块至少拥有 1 个有效监督目标。',
    sourceFile: 'deepspec/modeling/dspark/common.py',
    sourceSymbol: 'build_anchor_candidate_mask',
  });

  const vInoise = sb.addVar({
    id: 'trn/I_noise',
    col: 2,
    row: 0,
    name: 'I_noise',
    axes: [ax('b', B, '批大小 B'), ax('t', Q, '展平草稿槽 N×7')],
    summary: `每个采样锚点构造 [锚点真词, c_mask×6] 共 7 个词编号，将 N=${N} 个草稿块展平拼成长度为 ${Q} 的输入词编号序列。`,
    sourceFile: 'deepspec/modeling/dspark/common.py',
    sourceSymbol: 'noise_input_ids',
  });
  sb.addFormula({
    id: 'trn/f_inoise',
    col: 2,
    row: 0,
    inputs: [vIds, vAnchors],
    outputVarId: vInoise,
    upperLatex: `\\begin{cases} \\mathrm{input\\_ids}_{b,\\,\\mathrm{anchors}_{b,n}}, & k = 0 \\\\ c_{\\mathrm{mask}}, & k \\in \\{1,2,3,4,5,6\\} \\end{cases}`,
    lowerLatex: `t = 7n + k\\;(n\\in[0,${N - 1}],\\, ${N}\\times 7=${Q}),\\quad c_{\\mathrm{mask}} = ${preset.maskTokenId}`,
    widthHint: 422,
    heightHint: 138,
    summary: `按锚点起点取出槽 0 真词编号，槽 1..6 填入固定掩码编号 c_mask=${preset.maskTokenId}，展平为 [B, N×7]。`,
    sourceFile: 'deepspec/modeling/dspark/common.py',
    sourceSymbol: 'create_noise_embed (ids)',
  });

  const vMflex = sb.addVar({
    id: 'trn/M_flex',
    col: 2,
    row: 1,
    name: 'M_flex',
    axes: [ax('b', B, '批大小 B'), ax('t', Q, '草稿查询 N×7'), ax('s', KV, '前文S + 草稿N×7')],
    summary: 'FlexAttention 二维块稀疏加性掩码：每个草稿块对前文严格因果可见（s < anchors[b,n]，防止与块内槽 0 的锚点词重复），块内 7×7 全双向互看，不同锚点块间完全隔离。',
    sourceFile: 'deepspec/modeling/dspark/common.py',
    sourceSymbol: 'create_dspark_attention_mask',
  });
  sb.addFormula({
    id: 'trn/f_mflex',
    col: 2,
    row: 1,
    inputs: [vAnchors],
    outputVarId: vMflex,
    upperLatex: `\\begin{cases} 0, & (s < \\mathrm{anchors}_{b,n(t)}) \\;\\vee\\; \\big(s\\ge ${S}\\wedge n(s-${S})=n(t)\\big) \\\\ -\\infty, & \\text{其余不可见位置} \\end{cases}`,
    lowerLatex: `n(t)=\\lfloor t/7\\rfloor,\\quad b\\in[0,${B - 1}],\\; t\\in[0,${Q - 1}],\\; s\\in[0,${KV - 1}]`,
    widthHint: 462,
    heightHint: 142,
    summary: '编译为 Triton 块稀疏注意力内核，跳过全部 -∞ 空块并共享注入 5 层双流主干。',
    sourceFile: 'deepspec/modeling/dspark/common.py',
    sourceSymbol: 'create_block_mask(dspark_mask_mod)',
  });

  // Col 3: Step 2 of Plan B — Frozen Token Embedding Lookup ([2,28]->[2,28,5120]) & Context Fusion Bus
  const vXnoise = sb.addVar({
    id: 'trn/X_noise',
    col: 3,
    row: 0,
    name: 'X_noise',
    aliasTo: 'h_in',
    axes: [ax('b', B, '批大小 B'), ax('t', Q, '展平草稿槽 N×7'), ax('i', D, '隐藏维 D')],
    summary: '用展平草稿词编号序列 I_noise 查共享冻结词嵌入表 W_E 得到的初始草稿隐藏流，进入 ×5 循环作为初始 h_in。',
    sourceFile: 'deepspec/modeling/dspark/common.py',
    sourceSymbol: 'create_noise_embed',
  });
  sb.addFormula({
    id: 'trn/f_noise',
    col: 3,
    row: 0,
    inputs: [vInoise, vWE],
    outputVarId: vXnoise,
    upperLatex: `W_E\\big[I_{\\mathrm{noise},b,t},\\,:\\big]`,
    lowerLatex: `b\\in[0,${B - 1}],\\quad t\\in[0,${Q - 1}]`,
    widthHint: 280,
    summary: '按 I_noise 中的词编号从冻结词嵌入表 W_E 查出 [B, N×7, D] 草稿嵌入张量。',
    sourceFile: 'deepspec/modeling/dspark/common.py',
    sourceSymbol: 'embed_tokens(I_noise)',
  });

  const vCtarget = sb.addVar({
    id: 'trn/C_target',
    col: 3,
    row: 1,
    name: 'C_target',
    axes: [ax('b', B, '批大小 B'), ax('s', S, '序列长度 S'), ax('i', D, '隐藏维 D')],
    summary: '5 层拼接特征经线性降维 W_fc 与 hidden_norm 归一化后的只读上下文母线（前向只算 1 次广播至 5 层 K/V，反向汇聚全部 5 层 K/V 梯度更新 W_fc）。',
    sourceFile: 'deepspec/modeling/dspark/qwen3/modeling.py',
    sourceSymbol: 'self.hidden_norm(self.fc(target_hidden_states))',
  });
  sb.addFormula({
    id: 'trn/f_bus',
    col: 3,
    row: 1,
    inputs: [vHctx],
    outputVarId: vCtarget,
    upperLatex: `\\frac{C_{\\mathrm{raw}}}{\\sqrt{\\frac{1}{${D}}\\sum_{i=1}^{${D}} C_{\\mathrm{raw},i}^2 + \\varepsilon}}\\odot\\gamma_{\\mathrm{fc}}`,
    lowerLatex: `C_{\\mathrm{raw}} = H_{\\mathrm{ctx}} W_{\\mathrm{fc}},\\; W_{\\mathrm{fc}}\\in\\mathbb{R}^{${K * D}\\times ${D}},\\; \\gamma_{\\mathrm{fc}}\\in\\mathbb{R}^{${D}},\\; \\varepsilon=10^{-6}`,
    widthHint: 432,
    heightHint: 136,
    summary: '五层拼接特征线性压缩与母线 RMSNorm 归一化。',
    sourceFile: 'deepspec/modeling/dspark/qwen3/modeling.py',
    sourceSymbol: 'fc + hidden_norm',
  });

  // ==================== [LOOP x5: Columns 4..11] ====================
  const vHnorm = sb.addVar({
    id: 'trn/h_norm',
    col: 4,
    row: 0,
    name: 'h_norm',
    axes: [ax('b', B, '批大小 B'), ax('t', Q, '展平草稿槽 N×7'), ax('i', D, '隐藏维 D')],
    summary: '第 l 层草稿流输入 RMSNorm 归一化特征。',
    sourceFile: 'deepspec/modeling/dspark/qwen3/modeling.py',
    sourceSymbol: 'self.input_layernorm',
  });
  sb.addFormula({
    id: 'trn/f_ln1',
    col: 4,
    row: 0,
    inputs: [vXnoise],
    outputVarId: vHnorm,
    upperLatex: `\\frac{h_{\\mathrm{in}}}{\\sqrt{\\frac{1}{${D}}\\sum_{i=1}^{${D}} h_{\\mathrm{in},i}^2 + \\varepsilon}}\\odot\\gamma_{\\mathrm{in}}^{(l)}`,
    lowerLatex: `\\varepsilon = 10^{-6},\\quad \\gamma_{\\mathrm{in}}^{(l)}\\in\\mathbb{R}^{${D}}`,
    widthHint: 312,
    heightHint: 132,
    summary: '第 l 层输入 RMSNorm。',
    sourceFile: 'deepspec/modeling/dspark/qwen3/modeling.py',
    sourceSymbol: 'input_layernorm',
  });

  const vQnorm = sb.addVar({
    id: 'trn/Q_norm',
    col: 5,
    row: 0,
    name: 'Q_norm',
    axes: [ax('b', B, '批大小 B'), ax('t', Q, '仅草稿槽 N×7'), ax('h', Hq, '查询头 H_q'), ax('i', dh, '每头通道 d_h')],
    summary: '仅在展平的 N×7 个草稿槽上投影分头并完成头内 Q-RMSNorm。',
    sourceFile: 'deepspec/modeling/dspark/qwen3/modeling.py',
    sourceSymbol: 'q_norm(q_proj(hidden_states))',
  });
  sb.addFormula({
    id: 'trn/f_q',
    col: 5,
    row: 0,
    inputs: [vHnorm],
    outputVarId: vQnorm,
    upperLatex: `\\frac{q_{t,h}}{\\sqrt{\\frac{1}{${dh}}\\sum_{i=1}^{${dh}} q_{t,h,i}^2 + \\varepsilon}}\\odot\\gamma_q^{(l)}`,
    lowerLatex: `q_{t,h} = h_{\\mathrm{norm},t}\\,W_{Q,h}^{(l)},\\; W_{Q,h}^{(l)}\\in\\mathbb{R}^{${D}\\times ${dh}},\\; \\gamma_q^{(l)}\\in\\mathbb{R}^{${dh}},\\; \\varepsilon=10^{-6}`,
    widthHint: 432,
    heightHint: 138,
    summary: '草稿流 Q 线性分头与头内 RMSNorm。',
    sourceFile: 'deepspec/modeling/dspark/qwen3/modeling.py',
    sourceSymbol: 'q_proj + q_norm',
  });

  const vKnorm = sb.addVar({
    id: 'trn/K_norm',
    col: 5,
    row: 1,
    name: 'K_norm',
    axes: [ax('b', B, '批大小 B'), ax('s', KV, '上下文S + 草稿N×7'), ax('h', Hkv, 'KV 头 H_kv'), ax('i', dh, '每头通道 d_h')],
    summary: '上下文母线 C_target（S=16）与草稿流 h_norm（N×7=28）共乘 W_K 沿位置轴拼接为 44 位，并完成 K-RMSNorm。',
    sourceFile: 'deepspec/modeling/dspark/qwen3/modeling.py',
    sourceSymbol: 'k_norm(cat([k_ctx, k_draft]))',
  });
  sb.addFormula({
    id: 'trn/f_k',
    col: 5,
    row: 1,
    inputs: [vCtarget, vHnorm],
    outputVarId: vKnorm,
    upperLatex: `\\frac{k_{s,h}}{\\sqrt{\\frac{1}{${dh}}\\sum_{i=1}^{${dh}} k_{s,h,i}^2 + \\varepsilon}}\\odot\\gamma_k^{(l)}`,
    lowerLatex: `k_h = [C_{\\mathrm{target}} W_{K,h}^{(l)}\\,\\|\\,h_{\\mathrm{norm}} W_{K,h}^{(l)}],\\; W_{K,h}^{(l)}\\in\\mathbb{R}^{${D}\\times ${dh}},\\; \\gamma_k^{(l)}\\in\\mathbb{R}^{${dh}},\\; \\varepsilon=10^{-6}`,
    widthHint: 454,
    heightHint: 138,
    summary: '双源 Key 拼接与头内 K-RMSNorm。',
    sourceFile: 'deepspec/modeling/dspark/qwen3/modeling.py',
    sourceSymbol: 'k_proj + cat + k_norm',
  });

  const vVcat = sb.addVar({
    id: 'trn/V_cat',
    col: 5,
    row: 2,
    name: 'V_cat',
    axes: [ax('b', B, '批大小 B'), ax('s', KV, '上下文S + 草稿N×7'), ax('h', Hkv, 'KV 头 H_kv'), ax('i', dh, '每头通道 d_h')],
    summary: '上下文母线与草稿流共乘 W_V 拼接得到的 44 位双源 Value 张量。',
    sourceFile: 'deepspec/modeling/dspark/qwen3/modeling.py',
    sourceSymbol: 'cat([v_ctx, v_draft], dim=1)',
  });
  sb.addFormula({
    id: 'trn/f_v',
    col: 5,
    row: 2,
    inputs: [vCtarget, vHnorm],
    outputVarId: vVcat,
    upperLatex: `\\Big[C_{\\mathrm{target}} W_{V,h}^{(l)}\\;\\Big\\|\\;h_{\\mathrm{norm}} W_{V,h}^{(l)}\\Big]`,
    lowerLatex: `W_{V,h}^{(l)}\\in\\mathbb{R}^{${D}\\times ${dh}},\\; h\\in[0,${Hkv - 1}],\\; ${S}+${Q}=${KV}`,
    widthHint: 374,
    summary: '双源 Value 投影与序列轴拼接。',
    sourceFile: 'deepspec/modeling/dspark/qwen3/modeling.py',
    sourceSymbol: 'v_proj + cat',
  });

  // Col 6: RoPE
  const vQrot = sb.addVar({
    id: 'trn/Q_rot',
    col: 6,
    row: 0,
    name: 'Q_rot',
    axes: [ax('b', B, '批大小 B'), ax('t', Q, '仅草稿槽 N×7'), ax('h', Hq, '查询头 H_q'), ax('i', dh, '每头通道 d_h')],
    summary: '切取 pos_ids 末尾 N×7=28 个草稿块绝对位置角度对 Q_norm 完成旋转的 Query 张量。',
    sourceFile: 'deepspec/modeling/dspark/qwen3/modeling.py',
    sourceSymbol: 'apply_dspark_rotary_pos_emb (q)',
  });
  sb.addFormula({
    id: 'trn/f_qrope',
    col: 6,
    row: 0,
    inputs: [vPos, vQnorm],
    outputVarId: vQrot,
    upperLatex: `\\begin{cases} Q_{\\mathrm{norm},t,h,i}\\cos\\theta_{t,i} - Q_{\\mathrm{norm},t,h,i+64}\\sin\\theta_{t,i}, & 0\\le i < 64 \\\\ Q_{\\mathrm{norm},t,h,i}\\cos\\theta_{t,i-64} + Q_{\\mathrm{norm},t,h,i-64}\\sin\\theta_{t,i-64}, & 64\\le i < 128 \\end{cases}`,
    lowerLatex: `\\theta_{t,j} = \\mathrm{pos\\_ids}_{b,${S}+t}\\cdot 1000000^{-2j/128},\\quad t\\in[0,${Q - 1}]`,
    widthHint: 472,
    heightHint: 148,
    summary: 'Query 尾部切片 RoPE 旋转编码。',
    sourceFile: 'deepspec/modeling/dspark/qwen3/modeling.py',
    sourceSymbol: 'apply_dspark_rotary_pos_emb',
  });

  const vKrot = sb.addVar({
    id: 'trn/K_rot',
    col: 6,
    row: 1,
    name: 'K_rot',
    axes: [ax('b', B, '批大小 B'), ax('s', KV, '上下文S + 草稿N×7'), ax('h', Hkv, 'KV 头 H_kv'), ax('i', dh, '每头通道 d_h')],
    summary: '全部 S+N×7=44 个位置的 K_norm 按 pos_ids 完成旋转编码后的双源 Key 张量。',
    sourceFile: 'deepspec/modeling/dspark/qwen3/modeling.py',
    sourceSymbol: 'apply_dspark_rotary_pos_emb (k)',
  });
  sb.addFormula({
    id: 'trn/f_krope',
    col: 6,
    row: 1,
    inputs: [vPos, vKnorm],
    outputVarId: vKrot,
    upperLatex: `\\begin{cases} K_{\\mathrm{norm},s,h,i}\\cos\\phi_{s,i} - K_{\\mathrm{norm},s,h,i+64}\\sin\\phi_{s,i}, & 0\\le i < 64 \\\\ K_{\\mathrm{norm},s,h,i}\\cos\\phi_{s,i-64} + K_{\\mathrm{norm},s,h,i-64}\\sin\\phi_{s,i-64}, & 64\\le i < 128 \\end{cases}`,
    lowerLatex: `\\phi_{s,j} = \\mathrm{pos\\_ids}_{b,s}\\cdot 1000000^{-2j/128},\\quad s\\in[0,${KV - 1}]`,
    widthHint: 478,
    heightHint: 148,
    summary: '全长双源 Key RoPE 旋转编码。',
    sourceFile: 'deepspec/modeling/dspark/qwen3/modeling.py',
    sourceSymbol: 'apply_dspark_rotary_pos_emb',
  });

  // Col 7 & 8: FlexAttention + Residual 1
  const vAprobs = sb.addVar({
    id: 'trn/A_probs',
    col: 7,
    row: 0,
    name: 'A_probs',
    axes: [ax('b', B, '批大小 B'), ax('h', Hq, '查询头 H_q'), ax('t', Q, '草稿查询 28'), ax('s', KV, '全部键值 44')],
    summary: '叠加 FlexAttention 二维块稀疏掩码 M_flex 后的归一化注意力分布。',
    sourceFile: 'deepspec/modeling/dspark/qwen3/modeling.py',
    sourceSymbol: 'flex_attention',
  });
  sb.addFormula({
    id: 'trn/f_flex_attn',
    col: 7,
    row: 0,
    inputs: [vMflex, vQrot, vKrot],
    outputVarId: vAprobs,
    upperLatex: `\\frac{e^{L_{h,t,s} + M_{\\mathrm{flex},t,s}}}{\\sum_{s'=0}^{${KV - 1}} e^{L_{h,t,s'} + M_{\\mathrm{flex},t,s'}}}`,
    lowerLatex: `L_{h,t,s} = \\frac{1}{\\sqrt{${dh}}}\\sum_{i=1}^{${dh}} Q_{\\mathrm{rot},t,h,i}\\,K_{\\mathrm{rot},s,\\lfloor h/${gRatio}\\rfloor,i}`,
    widthHint: 382,
    heightHint: 146,
    summary: 'GQA 块稀疏缩放点积与指数归一化。',
    sourceFile: 'deepspec/modeling/dspark/qwen3/modeling.py',
    sourceSymbol: 'flex_attention_forward',
  });

  const vHattn = sb.addVar({
    id: 'trn/H_attn',
    col: 8,
    row: 0,
    name: 'H_attn',
    axes: [ax('b', B, '批大小 B'), ax('t', Q, '展平草稿槽 N×7'), ax('i', D, '隐藏维 D')],
    summary: '汇聚双源 Value、乘 W_O 并与本层入口 h_in 相加后的第一残差隐藏态。',
    sourceFile: 'deepspec/modeling/dspark/qwen3/modeling.py',
    sourceSymbol: 'residual + attn_output',
  });
  sb.addFormula({
    id: 'trn/f_res1',
    col: 8,
    row: 0,
    inputs: [vAprobs, vVcat, vXnoise],
    outputVarId: vHattn,
    upperLatex: `h_{\\mathrm{in},t} + \\sum_{h=0}^{${Hq - 1}} O_{t,h}\\,W_{O,h}^{(l)}`,
    lowerLatex: `O_{t,h,i} = \\sum_{s=0}^{${KV - 1}} A_{\\mathrm{probs},h,t,s}\\,V_{\\mathrm{cat},s,\\lfloor h/${gRatio}\\rfloor,i},\\; W_{O,h}^{(l)}\\in\\mathbb{R}^{${dh}\\times ${D}}`,
    widthHint: 422,
    heightHint: 142,
    summary: '多头 Value 加权汇聚、输出线性投影与残差相加。',
    sourceFile: 'deepspec/modeling/dspark/qwen3/modeling.py',
    sourceSymbol: 'o_proj + residual',
  });

  // Col 9: Post-Attention RMSNorm
  const vAnorm = sb.addVar({
    id: 'trn/a_norm',
    col: 9,
    row: 0,
    name: 'a_norm',
    axes: [ax('b', B, '批大小 B'), ax('t', Q, '仅草稿槽 N×7'), ax('i', D, '隐藏维 D')],
    summary: '进入前馈子层前的 RMSNorm 通道归一化输出（仅含展平草稿槽位）。',
    sourceFile: 'deepspec/modeling/dspark/qwen3/modeling.py',
    sourceSymbol: 'self.post_attention_layernorm',
  });
  sb.addFormula({
    id: 'trn/f_ln2',
    col: 9,
    row: 0,
    inputs: [vHattn],
    outputVarId: vAnorm,
    upperLatex: `\\frac{H_{\\mathrm{attn}}}{\\sqrt{\\frac{1}{${D}}\\sum_{i=1}^{${D}} H_{\\mathrm{attn},i}^2 + \\varepsilon}}\\odot\\gamma_{\\mathrm{post}}^{(l)}`,
    lowerLatex: `\\varepsilon = 10^{-6},\\quad \\gamma_{\\mathrm{post}}^{(l)}\\in\\mathbb{R}^{${D}}`,
    widthHint: 320,
    heightHint: 132,
    summary: '前馈子层前的 RMSNorm 归一化。',
    sourceFile: 'deepspec/modeling/dspark/qwen3/modeling.py',
    sourceSymbol: 'post_attention_layernorm',
  });

  // Col 10 & 11: SwiGLU + Residual 2
  const vGmid = sb.addVar({
    id: 'trn/G_mid',
    col: 10,
    row: 0,
    name: 'G_mid',
    axes: [ax('b', B, '批大小 B'), ax('t', Q, '仅草稿槽 N×7'), ax('i', I, '前馈中间维 I')],
    summary: 'SwiGLU 门控升维与逐元素相乘后的中间特征（长序列上下文 C_target 不进入 MLP）。',
    sourceFile: 'deepspec/modeling/dspark/qwen3/modeling.py',
    sourceSymbol: 'Qwen3MLP (gate * up)',
  });
  sb.addFormula({
    id: 'trn/f_mlp_up',
    col: 10,
    row: 0,
    inputs: [vAnorm],
    outputVarId: vGmid,
    upperLatex: `\\frac{g}{1 + e^{-g}}\\odot u`,
    lowerLatex: `g = a_{\\mathrm{norm}} W_{\\mathrm{gate}}^{(l)},\\; u = a_{\\mathrm{norm}} W_{\\mathrm{up}}^{(l)},\\; W_{\\mathrm{gate}}^{(l)},W_{\\mathrm{up}}^{(l)}\\in\\mathbb{R}^{${D}\\times ${I}}`,
    widthHint: 416,
    heightHint: 132,
    summary: 'SwiGLU 初等指数分式门控与线性升维逐元素相乘。',
    sourceFile: 'deepspec/modeling/dspark/qwen3/modeling.py',
    sourceSymbol: 'Qwen3MLP (gate * up)',
  });

  const vHout = sb.addVar({
    id: 'trn/h_out',
    col: 11,
    row: 0,
    name: 'h_out',
    aliasTo: 'H_5',
    axes: [ax('b', B, '批大小 B'), ax('t', Q, '展平草稿槽 N×7'), ax('i', D, '隐藏维 D')],
    summary: '第 l 层最终残差输出；l < 4 回传下一层，第 5 层结束以 H_5 流出循环框。',
    sourceFile: 'deepspec/modeling/dspark/qwen3/modeling.py',
    sourceSymbol: 'decoder_layer output',
  });
  sb.addFormula({
    id: 'trn/f_res2',
    col: 11,
    row: 0,
    inputs: [vGmid, vHattn],
    outputVarId: vHout,
    upperLatex: `H_{\\mathrm{attn}} + G_{\\mathrm{mid}}\\,W_{\\mathrm{down}}^{(l)}`,
    lowerLatex: `W_{\\mathrm{down}}^{(l)}\\in\\mathbb{R}^{${I}\\times ${D}}`,
    widthHint: 280,
    summary: 'SwiGLU 线性降维与第二残差相加。',
    sourceFile: 'deepspec/modeling/dspark/qwen3/modeling.py',
    sourceSymbol: 'down_proj + residual',
  });

  sb.addLoop({
    id: 'trn_decoder_x5',
    badge: '×5',
    subtitleLatex: 'l = 0,\\,1,\\,2,\\,3,\\,4\\;(\\text{共享只读 } C_{\\mathrm{target}}, M_{\\mathrm{flex}})',
    tone: 'purple',
    startCol: 4,
    endCol: 11,
    fromVarId: vHout,
    toFormulaId: 'trn/f_ln1',
    loopLabelLatex: 'l = 0..3 \\;\\text{回传 } h_{\\mathrm{in}}',
  });

  // Col 12: Final RMSNorm + 4D Block Reshape & Prev Embeddings
  const vHout4d = sb.addVar({
    id: 'trn/H_out_4d',
    col: 12,
    row: 0,
    name: 'H_out_4d',
    axes: [ax('b', B, '批大小 B'), ax('n', N, '锚点块数 N'), ax('k', G, '块内 7 槽'), ax('i', D, '隐藏维 D')],
    summary: '5 层主干输出经最终 self.norm 归一化后，将展平草稿轴 N×7=28 重新拆回 [锚点块 N=4, 块内槽位 7] 的四维张量。',
    sourceFile: 'deepspec/modeling/dspark/qwen3/modeling.py',
    sourceSymbol: 'output_hidden_4d',
  });
  sb.addFormula({
    id: 'trn/f_norm_4d',
    col: 12,
    row: 0,
    inputs: [vHout],
    outputVarId: vHout4d,
    upperLatex: `\\frac{H_{5,\\,7n+k}}{\\sqrt{\\frac{1}{${D}}\\sum_{i=1}^{${D}} H_{5,\\,7n+k,i}^2+\\varepsilon}}\\odot\\gamma_{\\mathrm{final}}`,
    lowerLatex: `n\\in[0,${N - 1}],\\; k\\in[0,6]\\;(${Q}\\to ${N}\\times 7),\\; \\gamma_{\\mathrm{final}}\\in\\mathbb{R}^{${D}},\\; \\varepsilon=10^{-6}`,
    widthHint: 432,
    heightHint: 138,
    summary: '最终 RMSNorm 归一化并按 t = 7n + k 重塑为四维锚点块张量。',
    sourceFile: 'deepspec/modeling/dspark/qwen3/modeling.py',
    sourceSymbol: 'self.norm + reshape',
  });

  const vEprev = sb.addVar({
    id: 'trn/E_prev',
    col: 12,
    row: 1,
    name: 'E_prev',
    axes: [ax('b', B, '批大小 B'), ax('n', N, '锚点块数 N'), ax('k', G, '块内 7 槽'), ax('j', r, '低秩维 r')],
    summary: 'Teacher-Forcing 下已知真实前驱词编号 [锚点词, 目标词 0..5]，故无需串行采样，7 个槽位一次性并行查 W_1 表得到低秩前驱嵌入！',
    sourceFile: 'deepspec/modeling/dspark/markov_head.py',
    sourceSymbol: 'prev_embeddings',
  });
  sb.addFormula({
    id: 'trn/f_eprev',
    col: 12,
    row: 1,
    inputs: [vIds, vAnchors],
    outputVarId: vEprev,
    upperLatex: `W_1\\big[\\mathrm{input\\_ids}_{b,\\,\\mathrm{anchors}_{b,n}+k},\\,:\\big]`,
    lowerLatex: `W_1\\in\\mathbb{R}^{${V}\\times ${r}},\\quad b\\in[0,${B - 1}],\\; n\\in[0,${N - 1}],\\; k\\in[0,6]`,
    widthHint: 368,
    summary: '并行查取全部锚点各槽真实前驱词的 256 维嵌入，同时喂给 Markov 偏置与置信度头。',
    sourceFile: 'deepspec/modeling/dspark/markov_head.py',
    sourceSymbol: 'markov_w1(prev_token_ids)',
  });

  // Col 13: P_draft, P_target, eta_conf
  const vPdraft = sb.addVar({
    id: 'trn/P_draft',
    col: 13,
    row: 0,
    name: 'P_draft',
    axes: [ax('b', B, '批大小 B'), ax('n', N, '锚点块数 N'), ax('k', G, '块内 7 槽'), ax('v', V, '词表大小 V')],
    summary: '冻结 LM Head 基底分数并行叠加 VanillaMarkov 转移偏置 E_prev·W_2 并做 Softmax 得到的草稿预测词表分布。',
    sourceFile: 'deepspec/modeling/dspark/markov_head.py',
    sourceSymbol: 'draft_probs',
  });
  sb.addFormula({
    id: 'trn/f_pdraft',
    col: 13,
    row: 0,
    inputs: [vHout4d, vEprev, vWlm],
    outputVarId: vPdraft,
    upperLatex: `\\frac{e^{Z_{\\mathrm{draft},v}}}{\\sum_{v'=1}^{${V}} e^{Z_{\\mathrm{draft},v'}}}`,
    lowerLatex: `Z_{\\mathrm{draft}} = H_{\\mathrm{out\\_4d}} W_{\\mathrm{lm}} + E_{\\mathrm{prev}} W_2,\\; W_2\\in\\mathbb{R}^{${r}\\times ${V}}`,
    widthHint: 386,
    heightHint: 136,
    summary: 'Teacher-Forcing 并行叠加低秩转移偏置并归一化为草稿词表概率。',
    sourceFile: 'deepspec/modeling/dspark/markov_head.py',
    sourceSymbol: 'apply_block_logits + softmax',
  });

  const vPtarget = sb.addVar({
    id: 'trn/P_target',
    col: 13,
    row: 1,
    name: 'P_target',
    axes: [ax('b', B, '批大小 B'), ax('n', N, '锚点块数 N'), ax('k', G, '块内 7 槽'), ax('v', V, '词表大小 V')],
    summary: '按各锚点偏移 a_{b,n}+k 从缓存末层特征 H_last 采集对应状态并乘冻结 W_lm 现场还原出的自蒸馏教师词表分布（全程无梯度）。',
    sourceFile: 'deepspec/modeling/dspark/qwen3/modeling.py',
    sourceSymbol: 'target_probs',
  });
  sb.addFormula({
    id: 'trn/f_ptarget',
    col: 13,
    row: 1,
    inputs: [vHlast, vAnchors, vWlm],
    outputVarId: vPtarget,
    upperLatex: `\\frac{e^{Z_{\\mathrm{tgt},v}}}{\\sum_{v'=1}^{${V}} e^{Z_{\\mathrm{tgt},v'}}}`,
    lowerLatex: `Z_{\\mathrm{tgt},b,n,k} = H_{\\mathrm{last},b,\\,\\mathrm{anchors}_{b,n}+k}\\,W_{\\mathrm{lm}}`,
    widthHint: 368,
    heightHint: 136,
    summary: '按锚点槽位 gather 对齐末层特征并乘冻结输出头还原教师概率。',
    sourceFile: 'deepspec/modeling/dspark/qwen3/modeling.py',
    sourceSymbol: 'torch.gather + compute_logits',
  });

  const vEta = sb.addVar({
    id: 'trn/eta_conf',
    col: 13,
    row: 2,
    name: 'eta_conf',
    axes: [ax('b', B, '批大小 B'), ax('n', N, '锚点块数 N'), ax('k', G, '块内 7 槽')],
    summary: 'AcceptRatePredictor 输出的单步接受率预测 Logits（用于与理论自蒸馏接受率真值计算二元交叉熵损失）。',
    sourceFile: 'deepspec/modeling/dspark/common.py',
    sourceSymbol: 'confidence_logits',
  });
  sb.addFormula({
    id: 'trn/f_eta',
    col: 13,
    row: 2,
    inputs: [vHout4d, vEprev],
    outputVarId: vEta,
    upperLatex: `\\big[H_{\\mathrm{out\\_4d}}\\;\\big\\|\\;E_{\\mathrm{prev}}\\big]\\,w_c + b_c`,
    lowerLatex: `w_c\\in\\mathbb{R}^{${D + r}\\times 1},\\quad b_c\\in\\mathbb{R}^{1}`,
    widthHint: 320,
    summary: '拼接 5120 维主干隐藏态与 256 维前驱嵌入后线性输出置信度分数。',
    sourceFile: 'deepspec/modeling/dspark/common.py',
    sourceSymbol: 'AcceptRatePredictor.forward',
  });

  // Col 14 & 15: Position-decayed weight mask, stop-grad alpha_star, and L_total
  const vWloss = sb.addVar({
    id: 'trn/w_loss',
    col: 14,
    row: 0,
    name: 'w_loss',
    axes: [ax('b', B, '批大小 B'), ax('n', N, '锚点块数 N'), ax('k', G, '块内 7 槽')],
    summary: '连续有效前缀掩码（cumprod：一旦某槽越界或离开回复区，后续槽权重全清零）乘以 e^{-k/4.0} 指数位置衰减权重。',
    sourceFile: 'deepspec/modeling/dspark/loss.py',
    sourceSymbol: 'loss_weight_mask',
  });
  sb.addFormula({
    id: 'trn/f_wloss',
    col: 14,
    row: 0,
    inputs: [vLossMask, vAnchors],
    outputVarId: vWloss,
    upperLatex: `e^{-k/\\gamma_{\\mathrm{decay}}}\\prod_{j=0}^{k}\\mathbb{I}\\big[s_{n,j} < ${S}\\wedge \\mathrm{loss\\_mask}_{b,\\,s_{n,j}}=1\\big]`,
    lowerLatex: `s_{n,j} = \\mathrm{anchors}_{b,n} + j + 1,\\quad \\gamma_{\\mathrm{decay}} = 4.0,\\quad k\\in[0,6]`,
    widthHint: 424,
    heightHint: 128,
    summary: '构建与推理前缀拒绝机制一致的位置衰减损失权重掩码。',
    sourceFile: 'deepspec/modeling/dspark/loss.py',
    sourceSymbol: 'build_eval_mask + exp(-pos/4.0)',
  });

  const vAlphaStar = sb.addVar({
    id: 'trn/alpha_star',
    col: 14,
    row: 1,
    name: 'alpha_star',
    axes: [ax('b', B, '批大小 B'), ax('n', N, '锚点块数 N'), ax('k', G, '块内 7 槽')],
    summary: '根据总变差距离 1 - 0.5·||P_draft - P_target||_1 解析算出的理论拒绝采样接受率真值；必须执行 .detach() 截断梯度，防止置信度损失反向拉差草稿词表分布！',
    sourceFile: 'deepspec/modeling/dspark/loss.py',
    sourceSymbol: 'confidence_targets = accept_rate_3d.detach()',
  });
  sb.addFormula({
    id: 'trn/f_alphastar',
    col: 14,
    row: 1,
    inputs: [vPdraft, vPtarget],
    outputVarId: vAlphaStar,
    upperLatex: `\\min\\!\\left(1,\\,\\max\\!\\left(0,\\,1 - \\frac{1}{2}\\sum_{v=1}^{${V}}\\big|P_{\\mathrm{draft},v}-P_{\\mathrm{target},v}\\big|\\right)\\right)`,
    lowerLatex: `\\nabla_{\\theta}\\mathrm{alpha\\_star} = 0\\;(\\text{停止反向梯度})`,
    widthHint: 416,
    heightHint: 138,
    summary: '解析计算自蒸馏接受率真值并截断梯度。',
    sourceFile: 'deepspec/modeling/dspark/loss.py',
    sourceSymbol: 'accept_rate_3d.detach()',
  });

  const vLtotal = sb.addVar({
    id: 'trn/L_total',
    col: 15,
    row: 0,
    name: 'L_total',
    axes: [],
    scalarLatex: '\\text{标量}',
    summary: '加权混合总损失 0.9·L1 + 0.1·CE + 1.0·BCE：反向传播联合更新 fc、hidden_norm、5 层双流主干、VanillaMarkov W_1/W_2 与 AcceptRatePredictor。',
    sourceFile: 'deepspec/modeling/dspark/loss.py',
    sourceSymbol: 'compute_dspark_loss',
  });
  sb.addFormula({
    id: 'trn/f_ltotal',
    col: 15,
    row: 0,
    inputs: [vWloss, vPdraft, vPtarget, vIds, vAnchors, vEta, vAlphaStar],
    outputVarId: vLtotal,
    upperLatex: `\\frac{\\sum w_{\\mathrm{loss}}\\big(0.9\\,\\ell_{\\mathrm{L1}} + 0.1\\,\\ell_{\\mathrm{CE}} + 1.0\\,\\ell_{\\mathrm{BCE}}\\big)}{\\sum w_{\\mathrm{loss}}}`,
    lowerLatex: `\\begin{aligned} \\ell_{\\mathrm{L1}} &= \\|P_{\\mathrm{draft}}-P_{\\mathrm{target}}\\|_1,\\; \\ell_{\\mathrm{CE}} = -\\ln P_{\\mathrm{draft},y},\\; y=\\mathrm{input\\_ids}_{b,\\mathrm{anchors}_{b,n}+k+1} \\\\ \\ell_{\\mathrm{BCE}} &= \\ln(1+e^{\\mathrm{eta\\_conf}})-\\mathrm{alpha\\_star}\\cdot\\mathrm{eta\\_conf} \\end{aligned}`,
    widthHint: 468,
    heightHint: 170,
    summary: '按位置衰减掩码 w_loss 加权汇总 L1 分布对齐项、交叉熵项与二元交叉熵置信度校准项。',
    sourceFile: 'deepspec/modeling/dspark/loss.py',
    sourceSymbol: '_build_loss',
  });

  return sb.compile(`dspark-lr-trn-${presetId}`, 'training');
}

// Apply 1-click upstream/downstream trace highlighting without recomputing layout
export function highlightDsparkSchematic(
  schematic: DsparkSchematicModel,
  selectedId: string | null
): { nodes: DsparkFlowNode[]; edges: DsparkFlowEdge[] } {
  if (!selectedId || !schematic.details.has(selectedId)) {
    return { nodes: schematic.nodes, edges: schematic.edges };
  }
  const up = schematic.upstreamOf.get(selectedId) ?? new Set<string>();
  const down = schematic.downstreamOf.get(selectedId) ?? new Set<string>();

  const nodes = schematic.nodes.map((node) => {
    if (node.data.kind !== 'varCard' && node.data.kind !== 'formulaCard') return node;
    const trace: VarCardData['trace'] =
      node.id === selectedId
        ? 'selected'
        : up.has(node.id)
          ? 'upstream'
          : down.has(node.id)
            ? 'downstream'
            : 'muted';
    return { ...node, data: { ...node.data, trace } };
  });

  const inFocus = (id: string) => id === selectedId || up.has(id) || down.has(id);
  const edges = schematic.edges.map((edge) => {
    const active =
      !edge.data?.isLoopBack && inFocus(edge.source) && inFocus(edge.target);
    // Preserve each variable's distinct vivid wireColor during focus trace so parallel inputs stay distinguishable
    const stroke = edge.data?.isLoopBack
      ? '#c87b20'
      : edge.data?.wireColor ?? String(edge.style?.stroke ?? '#2563eb');
    return {
      ...edge,
      markerEnd: {
        type: MarkerType.ArrowClosed,
        color: stroke,
        width: active ? 15 : 14,
        height: active ? 15 : 14,
      },
      style: {
        ...edge.style,
        stroke,
        strokeWidth: active ? 2.5 : edge.style?.strokeWidth,
        opacity: edge.data?.isLoopBack ? 0.45 : active ? 1 : 0.13,
      },
      data: { ...edge.data!, active },
    };
  });

  return { nodes, edges };
}
