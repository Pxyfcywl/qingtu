import { useEffect, useImperativeHandle, useRef, forwardRef } from 'react';
import { EditorContent, useEditor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import CodeMark from '@tiptap/extension-code';
import type { Editor } from '@tiptap/core';
import { TableKit } from '@tiptap/extension-table';
import { TextSelection } from '@tiptap/pm/state';
import { QingtuTable } from './flat-table';
import { DiagramCodeBlock } from './DiagramCodeBlock';
import {
  AlignedCell,
  AlignedHeader,
  CODE_PLAIN_CLIPBOARD_MIME,
  FormattedPaste,
} from './FormattedPaste';
import { ListNumbers } from './ListNumbers';
import { math, MathClipboard } from './MathExtension';
import {
  CalloutNode,
  HighlightMark,
  SubscriptMark,
  SuperscriptMark,
  TaskList,
  TyporaShortcuts,
  TyporaTaskItem,
} from './TyporaExtensions';
import { getActiveCommentEditor, setActiveCommentEditor } from './CommentExtension';
import { recordInternalCodeCopy } from '../domain/code-format';
import { writeClipboardText } from '../bridge';
import {
  isCommentDocEmpty,
  parseCommentMarkdown,
  serializeCommentMarkdown,
} from '../domain/comment-markdown';
import type { RichNode } from '../domain/types';

const RichCodeMark = CodeMark.extend({ excludes: 'code' });

export const commentMarkdownExtensions = () => [
  StarterKit.configure({ undoRedo: {}, codeBlock: false, code: false }),
  RichCodeMark,
  TaskList,
  TyporaTaskItem,
  HighlightMark,
  SubscriptMark,
  SuperscriptMark,
  CalloutNode,
  TyporaShortcuts,
  DiagramCodeBlock.configure({ enableTabIndentation: true }),
  TableKit.configure({ table: false, tableCell: false, tableHeader: false }),
  QingtuTable.configure({ resizable: false }),
  AlignedCell,
  AlignedHeader,
  FormattedPaste,
  ListNumbers,
  math('mathBlock', false),
  math('mathInline', true),
  MathClipboard,
];

export interface CommentMarkdownEditorHandle {
  getEditor: () => Editor | null;
  getMarkdown: () => string;
  isEmpty: () => boolean;
  isComposing: () => boolean;
  focusEnd: () => void;
}

interface Props {
  initialMarkdown: string;
  onSave: () => void;
  onCancel: () => void;
  onChangeState?: (info: { isEmpty: boolean }) => void;
}

export const CommentMarkdownEditor = forwardRef<CommentMarkdownEditorHandle, Props>(
  function CommentMarkdownEditor({ initialMarkdown, onSave, onCancel, onChangeState }, ref) {
    const onSaveRef = useRef(onSave);
    onSaveRef.current = onSave;
    const onCancelRef = useRef(onCancel);
    onCancelRef.current = onCancel;
    const onChangeRef = useRef(onChangeState);
    onChangeRef.current = onChangeState;

    const composingRef = useRef(false);
    const editorRef = useRef<Editor | null>(null);
    const initialDocRef = useRef<RichNode | null>(null);
    if (!initialDocRef.current) {
      initialDocRef.current = parseCommentMarkdown(initialMarkdown);
    }

    const copySelectedCodeText = (
      current: Editor | null,
      event: ClipboardEvent,
      isCut: boolean
    ): boolean => {
      if (!current || current.isDestroyed) return false;
      const { state, view } = current;
      const sel = state.selection;
      if (sel.empty || !(sel instanceof TextSelection)) return false;
      const { $from, $to } = sel;
      if ($from.parent.type.name !== 'codeBlock' || !$from.sameParent($to)) return false;
      const selectedText = state.doc.textBetween(sel.from, sel.to, '\n', '\n');
      if (!selectedText) return false;
      recordInternalCodeCopy(selectedText);
      if (event.clipboardData) {
        event.clipboardData.clearData();
        event.clipboardData.setData('text/plain', selectedText);
        event.clipboardData.setData(CODE_PLAIN_CLIPBOARD_MIME, '1');
      } else {
        void writeClipboardText(selectedText);
      }
      if (isCut) {
        view.dispatch(state.tr.deleteSelection().scrollIntoView());
      }
      return true;
    };

    const editor = useEditor({
      extensions: commentMarkdownExtensions(),
      content: initialDocRef.current,
      autofocus: false,
      editorProps: {
        attributes: {
          class: 'rich-doc editor-content comment-md-prosemirror',
          role: 'textbox',
          'aria-multiline': 'true',
          'aria-label': '评论内容',
          'data-placeholder': '输入 Markdown 评论（支持 **粗体**、`代码`、$公式$、列表与富文本粘贴）…',
          spellcheck: 'false',
          autocorrect: 'off',
          autocapitalize: 'off',
        },
        handleKeyDown(_view, event) {
          if (event.isComposing || composingRef.current) return false;

          if (event.key === 'Escape') {
            if (document.querySelector('.math-popover')) return false;
            event.preventDefault();
            event.stopPropagation();
            onCancelRef.current();
            return true;
          }

          if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
            event.preventDefault();
            event.stopPropagation();
            onSaveRef.current();
            return true;
          }

          const current = editorRef.current;
          if (
            event.key === 'Tab' &&
            !event.ctrlKey &&
            !event.metaKey &&
            !event.altKey &&
            current
          ) {
            if (current.isActive('codeBlock')) return false;
            event.preventDefault();
            event.stopPropagation();
            if (current.isActive('table')) {
              if (event.shiftKey) current.commands.goToPreviousCell();
              else if (!current.commands.goToNextCell()) {
                current.chain().addRowAfter().goToNextCell().run();
              }
            } else if (current.isActive('taskItem')) {
              if (event.shiftKey) current.commands.liftListItem('taskItem');
              else current.commands.sinkListItem('taskItem');
            } else if (current.isActive('listItem')) {
              if (event.shiftKey) current.commands.liftListItem('listItem');
              else current.commands.sinkListItem('listItem');
            }
            return true;
          }

          return false;
        },
        handleDOMEvents: {
          beforeinput(_view, event) {
            const inputEvent = event as InputEvent;
            const inputType = inputEvent.inputType;
            if (inputType === 'historyUndo' || inputType === 'historyRedo') {
              event.preventDefault();
              const current = editorRef.current;
              if (current && !current.isDestroyed && !composingRef.current && !current.view.composing) {
                if (inputType === 'historyRedo') current.commands.redo();
                else current.commands.undo();
              }
              return true;
            }
            if (
              inputType === 'insertReplacementText' &&
              !inputEvent.isComposing &&
              !composingRef.current &&
              !editorRef.current?.view.composing
            ) {
              event.preventDefault();
              return true;
            }
            return false;
          },
          copy(_view, event) {
            if (copySelectedCodeText(editorRef.current, event, false)) {
              event.preventDefault();
              return true;
            }
            return false;
          },
          cut(_view, event) {
            if (copySelectedCodeText(editorRef.current, event, true)) {
              event.preventDefault();
              return true;
            }
            return false;
          },
          compositionstart() {
            composingRef.current = true;
            return false;
          },
          compositionend() {
            composingRef.current = false;
            return false;
          },
        },
      },
      onCreate({ editor: ed }) {
        const empty = isCommentDocEmpty(ed.state.doc.toJSON() as RichNode);
        onChangeRef.current?.({ isEmpty: empty });
      },
      onUpdate({ editor: ed }) {
        const empty = isCommentDocEmpty(ed.state.doc.toJSON() as RichNode);
        onChangeRef.current?.({ isEmpty: empty });
      },
    });

    editorRef.current = editor;

    useEffect(() => {
      if (!editor) return;
      setActiveCommentEditor(editor);
      const frame = requestAnimationFrame(() => {
        if (editor.isDestroyed) return;
        const endPos = editor.state.doc.content.size;
        editor.view.dispatch(
          editor.state.tr.setSelection(TextSelection.near(editor.state.doc.resolve(endPos), -1))
        );
        editor.view.dom.focus({ preventScroll: true });
      });
      return () => {
        cancelAnimationFrame(frame);
        if (getActiveCommentEditor() === editor) {
          setActiveCommentEditor(null);
        }
      };
    }, [editor]);

    useImperativeHandle(
      ref,
      () => ({
        getEditor: () => (editor && !editor.isDestroyed ? editor : null),
        getMarkdown: () => {
          if (!editor || editor.isDestroyed) return '';
          return serializeCommentMarkdown(editor.state.doc.toJSON() as RichNode);
        },
        isEmpty: () => {
          if (!editor || editor.isDestroyed) return true;
          return isCommentDocEmpty(editor.state.doc.toJSON() as RichNode);
        },
        isComposing: () =>
          composingRef.current || Boolean(editor && !editor.isDestroyed && editor.view.composing),
        focusEnd: () => {
          if (!editor || editor.isDestroyed) return;
          const endPos = editor.state.doc.content.size;
          editor.view.dispatch(
            editor.state.tr.setSelection(TextSelection.near(editor.state.doc.resolve(endPos), -1))
          );
          editor.view.dom.focus({ preventScroll: true });
        },
      }),
      [editor]
    );

    return (
      <div className="comment-md-shell">
        <EditorContent editor={editor} />
      </div>
    );
  }
);

export default CommentMarkdownEditor;
