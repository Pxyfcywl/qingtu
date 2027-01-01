import {
  Extension,
  InputRule,
  Mark,
  Node,
  markInputRule,
  markPasteRule,
  mergeAttributes,
} from '@tiptap/core';
import { TaskItem, TaskList } from '@tiptap/extension-list';
import { Plugin, TextSelection } from '@tiptap/pm/state';
import {
  CALLOUT_META,
  CALLOUT_ORDER,
  normalizeCalloutKind,
  type CalloutKind,
} from '../domain/callout';

export { CALLOUT_META, CALLOUT_ORDER, normalizeCalloutKind, type CalloutKind };

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    highlightMark: {
      toggleHighlight: () => ReturnType;
    };
    subscriptMark: {
      toggleSubscript: () => ReturnType;
    };
    superscriptMark: {
      toggleSuperscript: () => ReturnType;
    };
    calloutNode: {
      toggleCallout: (kind?: CalloutKind) => ReturnType;
    };
  }
}

export { TaskList };

/**
 * Enhanced Typora-style TaskItem:
 * - Supports `[] `, `[ ] `, `[x] `, `[X] ` on plain lines
 * - Also converts `- [] `, `- [ ] `, `- [x] ` cleanly even after `- ` has already triggered a bulletList!
 * - Supports nested subtasks via Tab / Shift+Tab
 */
export const TyporaTaskItem = TaskItem.extend({
  addInputRules() {
    const parentRules = this.parent?.() ?? [];
    const bulletToTaskRule = new InputRule({
      find: /^\s*(?:[-*+]\s+)?\[([ xX]?)\]\s$/,
      handler: ({ state, range, match, chain, commands }) => {
        const checked = (match[1] ?? '').toLowerCase() === 'x';
        const $from = state.doc.resolve(range.from);
        let inBulletItem = false;
        let inTaskItem = false;
        for (let d = $from.depth; d > 0; d--) {
          const name = $from.node(d).type.name;
          if (name === 'taskItem') {
            inTaskItem = true;
            break;
          }
          if (name === 'listItem') {
            inBulletItem = true;
            break;
          }
        }
        if (inTaskItem) {
          chain().deleteRange(range).updateAttributes('taskItem', { checked }).run();
          return;
        }
        if (inBulletItem) {
          chain().deleteRange(range).toggleTaskList().updateAttributes('taskItem', { checked }).run();
          return;
        }
        // Standalone paragraph: convert directly to taskList > taskItem
        commands.command(({ tr }) => {
          tr.delete(range.from, range.to);
          return true;
        });
        commands.toggleTaskList();
        if (checked) {
          commands.updateAttributes('taskItem', { checked: true });
        }
      },
    });
    return [bulletToTaskRule, ...parentRules];
  },
}).configure({
  nested: true,
  HTMLAttributes: { class: 'task-item', 'data-type': 'taskItem' },
});

export const HighlightMark = Mark.create({
  name: 'highlight',
  parseHTML() {
    return [{ tag: 'mark' }];
  },
  renderHTML({ HTMLAttributes }) {
    return ['mark', mergeAttributes({ class: 'rich-highlight' }, HTMLAttributes), 0];
  },
  addCommands() {
    return {
      toggleHighlight:
        () =>
        ({ commands }) =>
          commands.toggleMark(this.name),
    };
  },
  addKeyboardShortcuts() {
    return {
      'Mod-Shift-h': () => this.editor.commands.toggleHighlight(),
    };
  },
  addInputRules() {
    return [
      markInputRule({
        find: /(?:^|[^=])(==([^=\n]+)==)$/,
        type: this.type,
      }),
    ];
  },
  addPasteRules() {
    return [
      markPasteRule({
        find: /(?:^|[^=])(==([^=\n]+)==)/g,
        type: this.type,
      }),
    ];
  },
});

export const SubscriptMark = Mark.create({
  name: 'subscript',
  excludes: 'superscript',
  parseHTML() {
    return [{ tag: 'sub' }];
  },
  renderHTML({ HTMLAttributes }) {
    return ['sub', HTMLAttributes, 0];
  },
  addCommands() {
    return {
      toggleSubscript:
        () =>
        ({ commands }) =>
          commands.toggleMark(this.name),
    };
  },
  addInputRules() {
    return [
      markInputRule({
        find: /(?:^|[^~])(~([^~\s\n]+)~)$/,
        type: this.type,
      }),
    ];
  },
});

export const SuperscriptMark = Mark.create({
  name: 'superscript',
  excludes: 'subscript',
  parseHTML() {
    return [{ tag: 'sup' }];
  },
  renderHTML({ HTMLAttributes }) {
    return ['sup', HTMLAttributes, 0];
  },
  addCommands() {
    return {
      toggleSuperscript:
        () =>
        ({ commands }) =>
          commands.toggleMark(this.name),
    };
  },
  addInputRules() {
    return [
      markInputRule({
        find: /(?:^|[^^])(\^([^^\s\n]+)\^)$/,
        type: this.type,
      }),
    ];
  },
});

export const CalloutNode = Node.create({
  name: 'callout',
  group: 'block',
  content: 'block+',
  defining: true,
  addAttributes() {
    return {
      kind: {
        default: 'note',
        parseHTML: element => normalizeCalloutKind(element.getAttribute('data-callout') ?? 'note') ?? 'note',
      },
      title: {
        default: null,
        parseHTML: element => element.getAttribute('data-title') || null,
      },
    };
  },
  parseHTML() {
    return [{ tag: 'aside[data-callout]' }];
  },
  renderHTML({ node, HTMLAttributes }) {
    const kind = (normalizeCalloutKind(String(node.attrs.kind ?? 'note')) ?? 'note') as CalloutKind;
    return [
      'aside',
      mergeAttributes(HTMLAttributes, {
        'data-callout': kind,
        ...(node.attrs.title ? { 'data-title': String(node.attrs.title) } : {}),
        class: `rich-callout callout-${kind}`,
      }),
      0,
    ];
  },
  addCommands() {
    return {
      toggleCallout:
        (kind: CalloutKind = 'note') =>
        ({ state, commands }) => {
          if (this.editor.isActive('callout')) {
            const currentKind = this.editor.getAttributes('callout').kind as CalloutKind;
            if (kind && currentKind !== kind) {
              return commands.updateAttributes('callout', { kind });
            }
            return commands.lift(this.name);
          }
          const { $from } = state.selection;
          if ($from.depth >= 1 && $from.node($from.depth - 1)?.type.name === 'blockquote') {
            return commands.lift('blockquote') && commands.wrapIn(this.name, { kind, title: null });
          }
          return commands.wrapIn(this.name, { kind, title: null });
        },
    };
  },
  addNodeView() {
    return ({ node, view, getPos }) => {
      let current = node;
      const dom = document.createElement('aside');
      const header = document.createElement('div');
      header.className = 'callout-header';
      header.contentEditable = 'false';

      const badge = document.createElement('button');
      badge.type = 'button';
      badge.className = 'callout-badge';
      badge.title = '点击切换提示块类型（笔记 / 技巧 / 重点 / 注意 / 警告）';

      const titleInput = document.createElement('input');
      titleInput.type = 'text';
      titleInput.className = 'callout-title-input';
      titleInput.spellcheck = false;
      titleInput.setAttribute('spellcheck', 'false');
      titleInput.setAttribute('autocorrect', 'off');
      titleInput.setAttribute('autocapitalize', 'off');
      titleInput.setAttribute('aria-label', '提示块标题');

      let composing = false;
      titleInput.addEventListener('compositionstart', () => {
        composing = true;
      });
      titleInput.addEventListener('compositionend', () => {
        composing = false;
        const pos = typeof getPos === 'function' ? getPos() : undefined;
        if (typeof pos === 'number') {
          const val = titleInput.value.trim() || null;
          view.dispatch(view.state.tr.setNodeMarkup(pos, undefined, { ...current.attrs, title: val }));
        }
      });
      titleInput.addEventListener('input', () => {
        if (composing) return;
        const pos = typeof getPos === 'function' ? getPos() : undefined;
        if (typeof pos === 'number') {
          const val = titleInput.value.trim() || null;
          view.dispatch(view.state.tr.setNodeMarkup(pos, undefined, { ...current.attrs, title: val }));
        }
      });
      titleInput.addEventListener('keydown', e => {
        if (e.key === 'Enter' && !e.isComposing) {
          e.preventDefault();
          const pos = typeof getPos === 'function' ? getPos() : undefined;
          if (typeof pos === 'number') {
            const tr = view.state.tr;
            tr.setSelection(TextSelection.near(tr.doc.resolve(Math.min(tr.doc.content.size, pos + 2))));
            view.dispatch(tr);
            view.focus();
          }
        }
      });

      badge.addEventListener('mousedown', e => e.preventDefault());
      badge.addEventListener('click', e => {
        e.preventDefault();
        e.stopPropagation();
        const pos = typeof getPos === 'function' ? getPos() : undefined;
        if (typeof pos !== 'number') return;
        const curKind = (normalizeCalloutKind(String(current.attrs.kind ?? 'note')) ?? 'note') as CalloutKind;
        const nextKind = CALLOUT_ORDER[(CALLOUT_ORDER.indexOf(curKind) + 1) % CALLOUT_ORDER.length];
        view.dispatch(view.state.tr.setNodeMarkup(pos, undefined, { ...current.attrs, kind: nextKind }));
      });

      const body = document.createElement('div');
      body.className = 'callout-content';
      header.append(badge, titleInput);
      dom.append(header, body);

      const sync = () => {
        const kind = (normalizeCalloutKind(String(current.attrs.kind ?? 'note')) ?? 'note') as CalloutKind;
        const meta = CALLOUT_META[kind];
        dom.className = `rich-callout callout-${kind} editor-callout`;
        dom.setAttribute('data-callout', kind);
        badge.textContent = `${meta.label} · ${meta.tag}`;
        titleInput.placeholder = `${meta.label}标题（可选）`;
        const desired = current.attrs.title ? String(current.attrs.title) : '';
        if (document.activeElement !== titleInput && titleInput.value !== desired) {
          titleInput.value = desired;
        }
      };
      sync();

      return {
        dom,
        contentDOM: body,
        stopEvent: event => header.contains(event.target as globalThis.Node),
        ignoreMutation: mutation => mutation.type !== 'selection' && !body.contains(mutation.target),
        update(next) {
          if (next.type !== current.type) return false;
          current = next;
          sync();
          return true;
        },
      };
    };
  },
  addInputRules() {
    return [
      new InputRule({
        find: /^(?:>\s*)?\[!([a-zA-Z]+)\]\s$/,
        handler: ({ state, range, match, chain }) => {
          const kind = normalizeCalloutKind(match[1] ?? '');
          if (!kind) return null;
          const $from = state.doc.resolve(range.from);
          let blockquoteDepth = -1;
          for (let d = $from.depth; d > 0; d--) {
            if ($from.node(d).type.name === 'blockquote') {
              blockquoteDepth = d;
              break;
            }
          }
          if (blockquoteDepth > 0) {
            const bqStart = $from.before(blockquoteDepth);
            const bqEnd = $from.after(blockquoteDepth);
            chain()
              .insertContentAt({ from: bqStart, to: bqEnd }, { type: 'callout', attrs: { kind, title: null }, content: [{ type: 'paragraph' }] })
              .setTextSelection(bqStart + 2)
              .run();
            return;
          }
          chain()
            .deleteRange(range)
            .wrapIn(this.name, { kind, title: null })
            .run();
        },
      }),
    ];
  },
});

function parsePipeTableRow(line: string): string[] | null {
  const trimmed = line.trim();
  if (!trimmed.startsWith('|') || !trimmed.endsWith('|')) return null;
  const cells = trimmed
    .slice(1, -1)
    .split('|')
    .map(c => c.trim());
  if (cells.length < 2 || cells.length > 12) return null;
  return cells;
}

/**
 * Typora keyboard shortcuts & Enter-key live Markdown block triggers:
 * - `$$` + Enter -> opens mathBlock editor
 * - ```` ```lang ```` + Enter -> opens codeBlock (or Pele Mermaid diagram live preview!)
 * - `| col1 | col2 |` + Enter -> creates GFM table with headers
 * - `---` or `***` + Enter -> horizontalRule
 * - `> [!NOTE] Optional Title` + Enter -> Callout block
 * - `Cmd/Ctrl + 1..6` -> Heading 1..6, `Cmd/Ctrl + 0` -> Paragraph
 * - `Cmd/Ctrl + Shift + M` -> Math Block, `Cmd/Ctrl + Shift + T` -> Todo Task List
 */
export const TyporaShortcuts = Extension.create({
  name: 'typoraShortcuts',
  priority: 1050,
  addKeyboardShortcuts() {
    return {
      'Mod-1': () => this.editor.commands.toggleHeading({ level: 1 }),
      'Mod-2': () => this.editor.commands.toggleHeading({ level: 2 }),
      'Mod-3': () => this.editor.commands.toggleHeading({ level: 3 }),
      'Mod-4': () => this.editor.commands.toggleHeading({ level: 4 }),
      'Mod-5': () => this.editor.commands.toggleHeading({ level: 5 }),
      'Mod-6': () => this.editor.commands.toggleHeading({ level: 6 }),
      'Mod-0': () => this.editor.commands.setParagraph(),
      'Mod-Shift-x': () => this.editor.commands.toggleStrike(),
      'Alt-Shift-5': () => this.editor.commands.toggleStrike(),
      'Mod-Shift-t': () => this.editor.commands.toggleTaskList(),
      'Mod-Shift-m': () =>
        this.editor.commands.insertContent({ type: 'mathBlock', attrs: { latex: '' } }),
    };
  },
  addProseMirrorPlugins() {
    const editor = this.editor;
    return [
      new Plugin({
        props: {
          handleKeyDown(view, event) {
            if (
              event.key !== 'Enter' ||
              event.shiftKey ||
              event.ctrlKey ||
              event.metaKey ||
              event.altKey ||
              event.isComposing
            ) {
              return false;
            }
            const { state } = view;
            const { selection } = state;
            if (!selection.empty) return false;
            const { $from } = selection;
            if ($from.parent.type.name !== 'paragraph') return false;
            // Only trigger when cursor is at the end of the line
            if ($from.parentOffset !== $from.parent.content.size) return false;

            const lineText = $from.parent.textContent;
            const blockFrom = $from.before();
            const blockTo = $from.after();

            // 1. $$ + Enter -> Math Block
            if (/^\s*\$\$\s*$/.test(lineText)) {
              event.preventDefault();
              editor
                .chain()
                .focus()
                .insertContentAt({ from: blockFrom, to: blockTo }, [
                  { type: 'mathBlock', attrs: { latex: '' } },
                  { type: 'paragraph' },
                ])
                .run();
              return true;
            }

            // 2. ```lang + Enter (or ~~~lang + Enter) -> CodeBlock / Mermaid Diagram
            const fenceMatch = /^\s*(?:```|~~~)([a-zA-Z0-9_+-]*)\s*$/.exec(lineText);
            if (fenceMatch) {
              event.preventDefault();
              const language = fenceMatch[1]?.trim() || null;
              editor
                .chain()
                .focus()
                .insertContentAt(
                  { from: blockFrom, to: blockTo },
                  { type: 'codeBlock', attrs: { language } }
                )
                .setTextSelection(blockFrom + 1)
                .run();
              return true;
            }

            // 3. --- or *** + Enter -> Horizontal Rule
            if (/^\s*(?:---|___|\*\*\*)\s*$/.test(lineText)) {
              event.preventDefault();
              editor
                .chain()
                .focus()
                .insertContentAt({ from: blockFrom, to: blockTo }, [
                  { type: 'horizontalRule' },
                  { type: 'paragraph' },
                ])
                .setTextSelection(blockFrom + 2)
                .run();
              return true;
            }

            // 4. > [!NOTE] Optional title + Enter -> Callout
            const calloutMatch = /^\s*(?:>\s*)?\[!([a-zA-Z]+)\](?:[ \t]+(.+))?\s*$/.exec(lineText);
            if (calloutMatch) {
              const kind = normalizeCalloutKind(calloutMatch[1] ?? '');
              if (kind) {
                event.preventDefault();
                const title = calloutMatch[2]?.trim() || null;
                let replaceFrom = blockFrom;
                let replaceTo = blockTo;
                for (let d = $from.depth; d > 0; d--) {
                  if ($from.node(d).type.name === 'blockquote' && $from.node(d).childCount === 1) {
                    replaceFrom = $from.before(d);
                    replaceTo = $from.after(d);
                    break;
                  }
                }
                editor
                  .chain()
                  .focus()
                  .insertContentAt(
                    { from: replaceFrom, to: replaceTo },
                    { type: 'callout', attrs: { kind, title }, content: [{ type: 'paragraph' }] }
                  )
                  .setTextSelection(replaceFrom + 2)
                  .run();
                return true;
              }
            }

            // 5. | Col1 | Col2 | + Enter -> Table with header row & 1 body row
            const cells = parsePipeTableRow(lineText);
            if (cells) {
              event.preventDefault();
              const headerCells = cells.map(text => ({
                type: 'tableHeader',
                attrs: { colspan: 1, rowspan: 1, colwidth: null, align: null },
                content: [{ type: 'paragraph', ...(text ? { content: [{ type: 'text', text }] } : {}) }],
              }));
              const bodyCells = cells.map(() => ({
                type: 'tableCell',
                attrs: { colspan: 1, rowspan: 1, colwidth: null, align: null },
                content: [{ type: 'paragraph' }],
              }));
              editor
                .chain()
                .focus()
                .insertContentAt(
                  { from: blockFrom, to: blockTo },
                  {
                    type: 'table',
                    content: [
                      { type: 'tableRow', content: headerCells },
                      { type: 'tableRow', content: bodyCells },
                    ],
                  }
                )
                .run();
              // Move cursor into the first body cell
              requestAnimationFrame(() => {
                if (editor.isDestroyed) return;
                const doc = editor.state.doc;
                let firstBodyCellPos = -1;
                doc.nodesBetween(blockFrom, Math.min(doc.content.size, blockFrom + 400), (n, pos) => {
                  if (firstBodyCellPos === -1 && n.type.name === 'tableCell') {
                    firstBodyCellPos = pos + 2;
                    return false;
                  }
                  return true;
                });
                if (firstBodyCellPos > 0 && firstBodyCellPos <= doc.content.size) {
                  editor.commands.setTextSelection(firstBodyCellPos);
                }
              });
              return true;
            }

            return false;
          },
        },
      }),
    ];
  },
});
