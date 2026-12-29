import type { Editor } from '@tiptap/core';
import type { Node as PMNode, Schema } from '@tiptap/pm/model';
import { TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state';
import type { RichNode } from '../domain/types';

const pmToRichCache = new WeakMap<PMNode, RichNode>();
const richToPmCache = new WeakMap<RichNode, PMNode>();

export function pairPmAndRichNode(pmNode: PMNode, richNode: RichNode | undefined): void {
  if (!richNode || pmNode.isText || pmNode.type.name !== richNode.type) return;
  pmToRichCache.set(pmNode, richNode);
  richToPmCache.set(richNode, pmNode);
  if (
    !pmNode.isTextblock &&
    !pmNode.isAtom &&
    Array.isArray(richNode.content) &&
    pmNode.childCount === richNode.content.length
  ) {
    for (let i = 0; i < pmNode.childCount; i++) {
      pairPmAndRichNode(pmNode.child(i), richNode.content[i]);
    }
  }
}

export function seedPmRichCache(pmDoc: PMNode, richDoc: RichNode | undefined): void {
  if (!richDoc || pmDoc.type.name !== 'doc' || richDoc.type !== 'doc') return;
  pairPmAndRichNode(pmDoc, richDoc);
}

export function serializePmNodeIncremental(pmNode: PMNode): RichNode {
  const cached = pmToRichCache.get(pmNode);
  if (cached) return cached;

  let json: RichNode;
  if (!pmNode.isTextblock && !pmNode.isAtom && pmNode.childCount > 0) {
    const content: RichNode[] = new Array(pmNode.childCount);
    for (let i = 0; i < pmNode.childCount; i++) {
      content[i] = serializePmNodeIncremental(pmNode.child(i));
    }
    json = { type: pmNode.type.name };
    const attrs = pmNode.attrs;
    if (attrs) {
      for (const _key in attrs) {
        json.attrs = { ...attrs };
        break;
      }
    }
    json.content = content;
    if (pmNode.marks.length > 0) {
      json.marks = pmNode.marks.map(m => m.toJSON() as { type: string; attrs?: Record<string, unknown> });
    }
  } else {
    json = pmNode.toJSON() as RichNode;
  }

  pmToRichCache.set(pmNode, json);
  richToPmCache.set(json, pmNode);
  return json;
}

export function serializePmDocIncremental(pmDoc: PMNode): RichNode {
  if (pmDoc.childCount === 0) return { type: 'doc' };
  const content: RichNode[] = new Array(pmDoc.childCount);
  for (let i = 0; i < pmDoc.childCount; i++) {
    content[i] = serializePmNodeIncremental(pmDoc.child(i));
  }
  const docJson: RichNode = { type: 'doc', content };
  pmToRichCache.set(pmDoc, docJson);
  richToPmCache.set(docJson, pmDoc);
  return docJson;
}

export function materializeRichBlock(schema: Schema, richBlock: RichNode): PMNode {
  const cached = richToPmCache.get(richBlock);
  if (cached && cached.type.schema === schema) return cached;

  const nodeType = schema.nodes[richBlock.type];
  if (
    nodeType &&
    !nodeType.isTextblock &&
    !nodeType.isAtom &&
    !nodeType.isInline &&
    Array.isArray(richBlock.content) &&
    richBlock.content.length > 0 &&
    !richBlock.marks?.length
  ) {
    try {
      const children = richBlock.content.map(child => materializeRichBlock(schema, child));
      const created = nodeType.createChecked(richBlock.attrs ?? null, children);
      pairPmAndRichNode(created, richBlock);
      return created;
    } catch {
      // Fall back to canonical schema.nodeFromJSON below
    }
  }

  const built = schema.nodeFromJSON(richBlock);
  pairPmAndRichNode(built, richBlock);
  return built;
}

export function pmBlockEqualsRichBlock(schema: Schema, pmBlock: PMNode, richBlock: RichNode): boolean {
  if (pmToRichCache.get(pmBlock) === richBlock || richToPmCache.get(richBlock) === pmBlock) {
    return true;
  }
  if (pmBlock.type.name !== richBlock.type) return false;

  const candidate = materializeRichBlock(schema, richBlock);
  if (pmBlock.eq(candidate)) {
    // Re-bind richBlock to the live pmBlock in the current document so future
    // syncs and ProseMirror ViewTreeUpdater preMatch preserve strict === identity.
    pairPmAndRichNode(pmBlock, richBlock);
    return true;
  }
  return false;
}

function canDescendIntoContainer(schema: Schema, pmNode: PMNode, richNode: RichNode): boolean {
  if (pmNode.isTextblock || pmNode.isAtom || pmNode.type.name !== richNode.type) return false;
  if (!Array.isArray(richNode.content) || richNode.content.length === 0) return false;
  if (pmNode.marks.length > 0 || (richNode.marks && richNode.marks.length > 0)) return false;
  const nodeType = schema.nodes[richNode.type];
  if (!nodeType) return false;
  try {
    const probe = nodeType.createAndFill(richNode.attrs ?? null);
    return Boolean(probe && pmNode.sameMarkup(probe));
  } catch {
    return false;
  }
}

export function computeBodySyncTransaction(state: EditorState, targetBody: RichNode): Transaction | null {
  const schema = state.schema;
  const topBlocks: RichNode[] =
    Array.isArray(targetBody.content) && targetBody.content.length > 0
      ? targetBody.content
      : [{ type: 'paragraph' }];

  let oldContainer: PMNode = state.doc;
  let newBlocks: RichNode[] = topBlocks;
  let containerContentStart = 0;

  let prefix = 0;
  let oldEnd = oldContainer.childCount;
  let newEnd = newBlocks.length;

  while (true) {
    const oldCount = oldContainer.childCount;
    const newCount = newBlocks.length;
    prefix = 0;
    while (
      prefix < oldCount &&
      prefix < newCount &&
      pmBlockEqualsRichBlock(schema, oldContainer.child(prefix), newBlocks[prefix])
    ) {
      prefix++;
    }
    if (prefix === oldCount && prefix === newCount) {
      seedPmRichCache(state.doc, targetBody);
      return null;
    }

    oldEnd = oldCount;
    newEnd = newCount;
    while (
      oldEnd > prefix &&
      newEnd > prefix &&
      pmBlockEqualsRichBlock(schema, oldContainer.child(oldEnd - 1), newBlocks[newEnd - 1])
    ) {
      oldEnd--;
      newEnd--;
    }

    if (
      oldEnd - prefix === 1 &&
      newEnd - prefix === 1 &&
      canDescendIntoContainer(schema, oldContainer.child(prefix), newBlocks[prefix])
    ) {
      for (let i = 0; i < prefix; i++) {
        containerContentStart += oldContainer.child(i).nodeSize;
      }
      // Step inside the container's opening token (+1)
      containerContentStart += 1;
      oldContainer = oldContainer.child(prefix);
      newBlocks = newBlocks[prefix].content!;
      continue;
    }
    break;
  }

  let fromPos = containerContentStart;
  for (let i = 0; i < prefix; i++) {
    fromPos += oldContainer.child(i).nodeSize;
  }
  let toPos = fromPos;
  for (let i = prefix; i < oldEnd; i++) {
    toPos += oldContainer.child(i).nodeSize;
  }

  const finalizeTr = (tr: Transaction): Transaction => {
    tr.setMeta('preventUpdate', true);
    tr.setMeta('addToHistory', false);
    tr.setMeta('qingtuBodySync', true);
    if (tr.selection.from < 0 || tr.selection.to > tr.doc.content.size) {
      const clamped = Math.max(0, Math.min(fromPos, tr.doc.content.size));
      tr.setSelection(TextSelection.near(tr.doc.resolve(clamped)));
    }
    seedPmRichCache(tr.doc, targetBody);
    return tr;
  };

  try {
    const replacements = newBlocks.slice(prefix, newEnd).map(block => materializeRichBlock(schema, block));
    const tr = state.tr.replaceWith(fromPos, toPos, replacements);
    return finalizeTr(tr);
  } catch {
    const fullNodes = topBlocks.map(block => materializeRichBlock(schema, block));
    const tr = state.tr.replaceWith(0, state.doc.content.size, fullNodes);
    return finalizeTr(tr);
  }
}

export function syncEditorBodyIncremental(editor: Editor, targetBody: RichNode): boolean {
  if (editor.isDestroyed) return false;
  const tr = computeBodySyncTransaction(editor.state, targetBody);
  if (!tr) return false;
  editor.view.dispatch(tr);
  return true;
}
