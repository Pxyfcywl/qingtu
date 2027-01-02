import { parseMarkdownDocument, serializeMarkdownDocument } from './markdown-document';
import type { RichNode } from './types';

function promoteInlineNewlinesAndStripComments(nodes: RichNode[] | undefined): RichNode[] | undefined {
  if (!nodes?.length) return undefined;
  const out: RichNode[] = [];

  for (const node of nodes) {
    if (node.type === 'codeBlock') {
      out.push(node);
      continue;
    }
    if (node.type === 'text') {
      const cleanedMarks = node.marks?.filter(m => m.type !== 'comment');
      const marksProp = cleanedMarks?.length ? { marks: cleanedMarks } : {};
      const raw = node.text ?? '';
      if (!raw.includes('\n')) {
        out.push({ type: 'text', text: raw, ...marksProp });
        continue;
      }
      const lines = raw.split('\n');
      lines.forEach((seg, idx) => {
        if (idx > 0) out.push({ type: 'hardBreak' });
        if (seg.length > 0) {
          out.push({ type: 'text', text: seg, ...marksProp });
        }
      });
      continue;
    }
    const nextChildren = promoteInlineNewlinesAndStripComments(node.content);
    out.push({
      ...node,
      ...(nextChildren ? { content: nextChildren } : {}),
    });
  }

  return out.length ? out : undefined;
}

function fallbackPlainDoc(raw: string): RichNode {
  const normalized = raw.replace(/\r\n?/g, '\n');
  const paragraphs = normalized.split(/\n{2,}/);
  const content: RichNode[] = paragraphs
    .map((para): RichNode | null => {
      const lines = para.split('\n');
      const inl: RichNode[] = [];
      lines.forEach((line, idx) => {
        if (idx > 0) inl.push({ type: 'hardBreak' });
        if (line.length > 0) inl.push({ type: 'text', text: line });
      });
      return inl.length ? { type: 'paragraph', content: inl } : null;
    })
    .filter((n): n is RichNode => n !== null);

  return {
    type: 'doc',
    content: content.length ? content : [{ type: 'paragraph' }],
  };
}

/**
 * Parse a stored comment Markdown string into a RichNode document for
 * RichContent rendering and CommentMarkdownEditor editing.
 */
export function parseCommentMarkdown(source: string): RichNode {
  const normalized = source.replace(/\r\n?/g, '\n');
  if (!normalized.trim()) {
    return { type: 'doc', content: [{ type: 'paragraph' }] };
  }
  try {
    const parsed = parseMarkdownDocument(normalized);
    const content = promoteInlineNewlinesAndStripComments(parsed.content);
    return {
      type: 'doc',
      content: content?.length ? content : [{ type: 'paragraph' }],
    };
  } catch {
    return fallbackPlainDoc(normalized);
  }
}

function normalizeInlineNodes(nodes: RichNode[] | undefined): RichNode[] {
  if (!nodes?.length) return [];
  const out: RichNode[] = [];

  for (const child of nodes) {
    if (child.type === 'hardBreak') {
      out.push(child);
      continue;
    }
    if (child.type === 'mathInline') {
      const latex = String(child.attrs?.latex ?? '').trim();
      if (latex) out.push({ type: 'mathInline', attrs: { latex } });
      continue;
    }
    if (child.type === 'text') {
      const rawText = child.text ?? '';
      if (!rawText) continue;
      const marks = (child.marks ?? []).filter(m => m.type !== 'comment');
      const hasCode = marks.some(m => m.type === 'code');
      const hasFormattedMarks = marks.some(m => m.type !== 'code');

      // Move leading/trailing spaces out of non-code marks so markdown-document
      // never falls back to a qingtu-node-json block for "**bold **" selections.
      if (!hasCode && hasFormattedMarks && /^\s|\s$/.test(rawText)) {
        const lead = /^\s+/.exec(rawText)?.[0] ?? '';
        const trail = /\s+$/.exec(rawText)?.[0] ?? '';
        const core = rawText.slice(lead.length, rawText.length - trail.length);
        if (lead) out.push({ type: 'text', text: lead });
        if (core) out.push({ type: 'text', text: core, marks });
        if (trail && core) out.push({ type: 'text', text: trail });
        continue;
      }

      out.push({
        type: 'text',
        text: rawText,
        ...(marks.length ? { marks } : {}),
      });
    }
  }

  // Trim leading/trailing hardBreaks and pure-whitespace edge text
  while (out.length && out[0].type === 'hardBreak') out.shift();
  while (out.length && out[out.length - 1].type === 'hardBreak') out.pop();

  const hasSubstantive = out.some(
    n =>
      n.type === 'mathInline' ||
      (n.type === 'text' && (n.text ?? '').trim().length > 0)
  );
  return hasSubstantive ? out : [];
}

function cleanBlockNode(node: RichNode): RichNode | null {
  switch (node.type) {
    case 'paragraph':
    case 'heading': {
      const inl = normalizeInlineNodes(node.content);
      if (!inl.length) return null;
      return { ...node, content: inl };
    }
    case 'codeBlock': {
      const text = node.content?.map(c => c.text ?? '').join('') ?? '';
      if (!text.trim()) return null;
      const lang = String(node.attrs?.language ?? '');
      return {
        type: 'codeBlock',
        attrs: { language: lang === 'qingtu-node-json' ? 'json' : node.attrs?.language ?? null },
        content: [{ type: 'text', text }],
      };
    }
    case 'mathBlock': {
      const latex = String(node.attrs?.latex ?? '').trim();
      return latex ? { type: 'mathBlock', attrs: { latex } } : null;
    }
    case 'horizontalRule':
      return { type: 'horizontalRule' };
    case 'blockquote':
    case 'callout': {
      const children = (node.content ?? []).map(cleanBlockNode).filter((n): n is RichNode => n !== null);
      return children.length ? { ...node, content: children } : null;
    }
    case 'bulletList':
    case 'orderedList':
    case 'taskList': {
      const items = (node.content ?? [])
        .map((item): RichNode | null => {
          const itemChildren = (item.content ?? [])
            .map(cleanBlockNode)
            .filter((n): n is RichNode => n !== null);
          return itemChildren.length ? { ...item, content: itemChildren } : null;
        })
        .filter((n): n is RichNode => n !== null);
      return items.length ? { ...node, content: items } : null;
    }
    case 'table': {
      const rows = (node.content ?? []).map((row): RichNode => ({
        ...row,
        content: (row.content ?? []).map((cell): RichNode => {
          const firstPara = cell.content?.[0];
          const inl = normalizeInlineNodes(firstPara?.content).filter(n => n.type !== 'hardBreak');
          return {
            ...cell,
            content: [{ type: 'paragraph', ...(inl.length ? { content: inl } : {}) }],
          };
        }),
      }));
      const hasAnyCellContent = rows.some(row =>
        (row.content ?? []).some(cell => (cell.content?.[0]?.content?.length ?? 0) > 0)
      );
      return hasAnyCellContent ? { ...node, content: rows } : null;
    }
    default:
      return null;
  }
}

export function isCommentDocEmpty(doc: RichNode): boolean {
  const blocks = (doc.content ?? []).map(cleanBlockNode).filter((n): n is RichNode => n !== null);
  return blocks.length === 0;
}

/**
 * Serialize a RichNode document from CommentMarkdownEditor back into a clean
 * Markdown string suitable for `[原文]{>>color: markdown<<}`.
 */
export function serializeCommentMarkdown(doc: RichNode): string {
  const blocks = (doc.content ?? []).map(cleanBlockNode).filter((n): n is RichNode => n !== null);
  if (!blocks.length) return '';
  return serializeMarkdownDocument({ type: 'doc', content: blocks }).trim();
}
