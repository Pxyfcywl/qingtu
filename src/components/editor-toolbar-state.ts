import { NodeSelection, type EditorState } from '@tiptap/pm/state';
import type { Mark, ResolvedPos } from '@tiptap/pm/model';

export interface EditorToolbarState {
  headingLevel: number;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strike: boolean;
  highlight: boolean;
  comment: boolean;
  code: boolean;
  bulletList: boolean;
  orderedList: boolean;
  taskList: boolean;
  blockquote: boolean;
  callout: boolean;
  inCodeBlock: boolean;
  codeLanguage: string;
  inTable: boolean;
  tableFlat: boolean;
  inColumns: boolean;
  columnsRatio: string;
  signature: string;
}

const INLINE_MARK_SCAN_CAP = 4096;
const LARGE_SELECTION_EDGE_SAMPLE = 512;

interface MarkFlags {
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strike: boolean;
  highlight: boolean;
  comment: boolean;
  code: boolean;
}

function createEmptyMarkFlags(): MarkFlags {
  return {
    bold: false,
    italic: false,
    underline: false,
    strike: false,
    highlight: false,
    comment: false,
    code: false,
  };
}

function recordMarks(marks: readonly Mark[], flags: MarkFlags): void {
  for (let i = 0; i < marks.length; i++) {
    switch (marks[i].type.name) {
      case 'bold':
        flags.bold = true;
        break;
      case 'italic':
        flags.italic = true;
        break;
      case 'underline':
        flags.underline = true;
        break;
      case 'strike':
        flags.strike = true;
        break;
      case 'highlight':
        flags.highlight = true;
        break;
      case 'comment':
        flags.comment = true;
        break;
      case 'code':
        flags.code = true;
        break;
    }
  }
}

function scanRangeMarksIntersection(state: EditorState, from: number, to: number): MarkFlags {
  // Intersect marks across non-empty text slices in [from, to] (matching Tiptap's
  // "active across selection" semantics) in a SINGLE pass without array allocations.
  let seenText = false;
  let mask = 0b1111111;
  state.doc.nodesBetween(from, to, node => {
    if (mask === 0) return false;
    if (!node.isText) return true;
    const textLen = node.text?.length ?? 0;
    if (textLen === 0) return true;
    seenText = true;
    let nodeMask = 0;
    const marks = node.marks;
    for (let i = 0; i < marks.length; i++) {
      switch (marks[i].type.name) {
        case 'bold':
          nodeMask |= 1;
          break;
        case 'italic':
          nodeMask |= 2;
          break;
        case 'underline':
          nodeMask |= 4;
          break;
        case 'strike':
          nodeMask |= 8;
          break;
        case 'highlight':
          nodeMask |= 16;
          break;
        case 'comment':
          nodeMask |= 32;
          break;
        case 'code':
          nodeMask |= 64;
          break;
      }
    }
    mask &= nodeMask;
    return false;
  });

  if (!seenText) return createEmptyMarkFlags();
  return {
    bold: (mask & 1) !== 0,
    italic: (mask & 2) !== 0,
    underline: (mask & 4) !== 0,
    strike: (mask & 8) !== 0,
    highlight: (mask & 16) !== 0,
    comment: (mask & 32) !== 0,
    code: (mask & 64) !== 0,
  };
}

function collectAncestorContext($pos: ResolvedPos) {
  let headingLevel = 0;
  let bulletList = false;
  let orderedList = false;
  let taskList = false;
  let blockquote = false;
  let callout = false;
  let inCodeBlock = false;
  let codeLanguage = '';
  let inTable = false;
  let tableFlat = false;
  let inColumns = false;
  let columnsRatio = '';

  for (let d = $pos.depth; d >= 1; d--) {
    const node = $pos.node(d);
    switch (node.type.name) {
      case 'heading':
        if (!headingLevel) headingLevel = Number(node.attrs?.level ?? 0) || 0;
        break;
      case 'codeBlock':
        if (!inCodeBlock) {
          inCodeBlock = true;
          codeLanguage = String(node.attrs?.language ?? '');
        }
        break;
      case 'bulletList':
        bulletList = true;
        break;
      case 'orderedList':
        orderedList = true;
        break;
      case 'taskList':
        taskList = true;
        break;
      case 'blockquote':
        blockquote = true;
        break;
      case 'callout':
        callout = true;
        break;
      case 'table':
        if (!inTable) {
          inTable = true;
          tableFlat = Boolean(node.attrs?.flat);
        }
        break;
      case 'columns':
        if (!inColumns) {
          inColumns = true;
          columnsRatio = String(node.attrs?.ratio ?? '');
        }
        break;
    }
  }

  return {
    headingLevel,
    bulletList,
    orderedList,
    taskList,
    blockquote,
    callout,
    inCodeBlock,
    codeLanguage,
    inTable,
    tableFlat,
    inColumns,
    columnsRatio,
  };
}

/**
 * Computes all formatting toolbar active flags & attributes in O(1) / bounded time.
 * Eliminates 30+ full-document `doc.nodesBetween(0, size)` traversals per mousemove
 * frame during Cmd+A / Option+A or multi-page drag selections in 500KB+ documents.
 */
export function inspectEditorToolbarState(state: EditorState): EditorToolbarState {
  const { selection } = state;
  const { $from, $to, from, to, empty } = selection;

  const startCtx = collectAncestorContext($from);
  let headingLevel = startCtx.headingLevel;
  let bulletList = startCtx.bulletList;
  let orderedList = startCtx.orderedList;
  let taskList = startCtx.taskList;
  let blockquote = startCtx.blockquote;
  let callout = startCtx.callout;
  let inCodeBlock = startCtx.inCodeBlock;
  let codeLanguage = startCtx.codeLanguage;
  let inTable = startCtx.inTable;
  let tableFlat = startCtx.tableFlat;
  let inColumns = startCtx.inColumns;
  let columnsRatio = startCtx.columnsRatio;

  if (selection instanceof NodeSelection) {
    const selected = selection.node;
    if (selected.type.name === 'heading') headingLevel = Number(selected.attrs?.level ?? 0) || 0;
    else if (selected.type.name === 'codeBlock') {
      inCodeBlock = true;
      codeLanguage = String(selected.attrs?.language ?? '');
    } else if (selected.type.name === 'table') {
      inTable = true;
      tableFlat = Boolean(selected.attrs?.flat);
    } else if (selected.type.name === 'columns') {
      inColumns = true;
      columnsRatio = String(selected.attrs?.ratio ?? '');
    }
  } else if (!empty && !$from.sameParent($to)) {
    const endCtx = collectAncestorContext($to);
    if (headingLevel !== endCtx.headingLevel) headingLevel = 0;
    bulletList = bulletList && endCtx.bulletList;
    orderedList = orderedList && endCtx.orderedList;
    taskList = taskList && endCtx.taskList;
    blockquote = blockquote && endCtx.blockquote;
    callout = callout && endCtx.callout;
    inCodeBlock = inCodeBlock && endCtx.inCodeBlock;
    if (!inCodeBlock) codeLanguage = '';
    inTable = inTable && endCtx.inTable;
    if (!inTable) tableFlat = false;
    inColumns = inColumns && endCtx.inColumns;
    if (!inColumns) columnsRatio = '';
  }

  let marks: MarkFlags;
  if (empty) {
    marks = createEmptyMarkFlags();
    recordMarks(state.storedMarks ?? $from.marks(), marks);
  } else if (to - from <= INLINE_MARK_SCAN_CAP) {
    marks = scanRangeMarksIntersection(state, from, to);
  } else {
    // Bounded O(1) edge-window intersection for huge multi-screen selections (e.g. Cmd+A on 500KB doc)
    const headMarks = scanRangeMarksIntersection(state, from, Math.min(to, from + LARGE_SELECTION_EDGE_SAMPLE));
    const tailMarks = scanRangeMarksIntersection(state, Math.max(from, to - LARGE_SELECTION_EDGE_SAMPLE), to);
    marks = {
      bold: headMarks.bold && tailMarks.bold,
      italic: headMarks.italic && tailMarks.italic,
      underline: headMarks.underline && tailMarks.underline,
      strike: headMarks.strike && tailMarks.strike,
      highlight: headMarks.highlight && tailMarks.highlight,
      comment: headMarks.comment && tailMarks.comment,
      code: headMarks.code && tailMarks.code,
    };
  }

  const signature = [
    headingLevel,
    Number(marks.bold),
    Number(marks.italic),
    Number(marks.underline),
    Number(marks.strike),
    Number(marks.highlight),
    Number(marks.comment),
    Number(marks.code),
    Number(bulletList),
    Number(orderedList),
    Number(taskList),
    Number(blockquote),
    Number(callout),
    Number(inCodeBlock),
    codeLanguage,
    Number(inTable),
    inTable ? String(tableFlat) : '0',
    Number(inColumns),
    columnsRatio,
  ].join('|');

  return {
    headingLevel,
    ...marks,
    bulletList,
    orderedList,
    taskList,
    blockquote,
    callout,
    inCodeBlock,
    codeLanguage,
    inTable,
    tableFlat,
    inColumns,
    columnsRatio,
    signature,
  };
}
