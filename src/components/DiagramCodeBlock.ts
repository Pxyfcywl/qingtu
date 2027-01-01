import CodeBlock from '@tiptap/extension-code-block';
import { AllSelection, TextSelection } from '@tiptap/pm/state';
import { writeClipboardText } from '../bridge';
import {
  canFormatStructuredCode,
  compactStructuredCode,
  isStructuredCodePretty,
  POPULAR_CODE_LANGUAGES,
  prettyFormatStructuredCode,
  recordInternalCodeCopy,
} from '../domain/code-format';
import { lowlight } from '../domain/code-highlight';
import { attachDiagram, isMermaid, openDiagram } from './diagram-runtime';
import { BEFORE_DISCRETE_EDIT_EVENT } from './FormattedPaste';
import { createSmartCodeHighlightPlugin } from './smart-code-highlight';
import { attachWidget, isHtmlWidgetLanguage, openWidgetFullscreen } from './widget-runtime';
import '../styles-diagrams.css';
import '../styles-widgets.css';

const ALL_LOWLIGHT_LANGS = lowlight.listLanguages();
const POPULAR_VALUES = new Set(POPULAR_CODE_LANGUAGES.map(item => item.value));

// Preserve the existing codeBlock schema and keyboard indentation,
// adding Feishu/Yuque-grade header bar (language selector, JSON/Dict pretty-print toggle,
// soft-wrap toggle, 2-stage Mod-A block select-all, and plain-text copy).
export const DiagramCodeBlock = CodeBlock.extend({
  addKeyboardShortcuts() {
    return {
      ...this.parent?.(),
      // Two-stage Mod-A inside codeBlock (Feishu / Yuque style):
      // 1st Cmd/Ctrl+A -> selects all code inside the current codeBlock only;
      // 2nd Cmd/Ctrl+A -> expands selection to the entire document.
      'Mod-a': () => {
        const { state, view } = this.editor;
        const { $from, $to } = state.selection;
        if ($from.parent.type.name !== this.name || !$from.sameParent($to)) {
          return false;
        }
        const blockStart = $from.start();
        const blockEnd = $from.end();
        if (blockEnd > blockStart && (state.selection.from > blockStart || state.selection.to < blockEnd)) {
          view.dispatch(state.tr.setSelection(TextSelection.create(state.doc, blockStart, blockEnd)));
          return true;
        }
        view.dispatch(state.tr.setSelection(new AllSelection(state.doc)));
        return true;
      },
    };
  },
  addProseMirrorPlugins() {
    return [...(this.parent?.() ?? []), createSmartCodeHighlightPlugin(this.name)];
  },
  addNodeView() {
    return ({ node, editor, getPos }) => {
      let current = node;
      let prevLanguage: string | undefined;
      let diagram: ReturnType<typeof attachDiagram> | undefined;
      let widget: ReturnType<typeof attachWidget> | undefined;
      let timer: ReturnType<typeof setTimeout> | undefined;
      let formatCheckTimer: ReturnType<typeof setTimeout> | undefined;
      let copyResetTimer: ReturnType<typeof setTimeout> | undefined;
      let closeModal: (() => void) | undefined;
      const initLang = String(node.attrs.language ?? '');
      let sourceCollapsed = isHtmlWidgetLanguage(initLang) && node.nodeSize > 360;
      let userToggledCollapse = false;
      let softWrap = true; // Default ON: 自动换行一屏看全

      const dom = document.createElement('div');
      dom.className = 'editor-code-block';

      // Feishu / Yuque-style persistent top header bar (outside <pre> so <pre>.textContent stays pure code!)
      const header = document.createElement('div');
      header.className = 'code-block-header nodrag';
      header.contentEditable = 'false';

      const langSelect = document.createElement('select');
      langSelect.className = 'code-block-lang-select';
      langSelect.setAttribute('aria-label', '代码块语言');
      for (const item of POPULAR_CODE_LANGUAGES) {
        const opt = document.createElement('option');
        opt.value = item.value;
        opt.textContent = item.label;
        langSelect.append(opt);
      }
      let allLangsPopulated = false;
      const ensureLanguageOption = (langValue: string) => {
        if (!langValue || POPULAR_VALUES.has(langValue) || allLangsPopulated) return;
        const existing = Array.from(langSelect.options).some(o => o.value === langValue);
        if (!existing) {
          const opt = document.createElement('option');
          opt.value = langValue;
          opt.textContent = langValue;
          langSelect.append(opt);
        }
      };
      const populateAllLanguageOptions = () => {
        if (allLangsPopulated) return;
        allLangsPopulated = true;
        const currentVal = langSelect.value;
        const existingValues = new Set(Array.from(langSelect.options).map(o => o.value));
        for (const extra of ALL_LOWLIGHT_LANGS) {
          if (existingValues.has(extra)) continue;
          const opt = document.createElement('option');
          opt.value = extra;
          opt.textContent = extra;
          langSelect.append(opt);
        }
        langSelect.value = currentVal;
      };
      ensureLanguageOption(initLang);
      langSelect.onpointerdown = populateAllLanguageOptions;
      langSelect.onfocus = populateAllLanguageOptions;
      langSelect.onchange = event => {
        event.stopPropagation();
        const pos = typeof getPos === 'function' ? getPos() : undefined;
        if (typeof pos !== 'number' || editor.isDestroyed) return;
        const nextLang = langSelect.value || null;
        editor.view.dom.dispatchEvent(new CustomEvent(BEFORE_DISCRETE_EDIT_EVENT));
        editor.view.dispatch(
          editor.state.tr.setNodeMarkup(pos, undefined, {
            ...current.attrs,
            language: nextLang,
          })
        );
      };

      const headerActions = document.createElement('div');
      headerActions.className = 'code-block-actions';

      const prettyBtn = document.createElement('button');
      prettyBtn.type = 'button';
      prettyBtn.className = 'code-copy-button';
      prettyBtn.hidden = true;

      const syncFormatButtonState = () => {
        const lang = String(current.attrs.language ?? '');
        if (isMermaid(lang) || isHtmlWidgetLanguage(lang) || current.nodeSize > 160_000) {
          prettyBtn.hidden = true;
          return;
        }
        const firstText = current.firstChild?.text ?? '';
        const trimmedStart = firstText.trimStart();
        if (!trimmedStart || (trimmedStart[0] !== '{' && trimmedStart[0] !== '[')) {
          prettyBtn.hidden = true;
          return;
        }
        const fullText = current.textContent;
        if (!canFormatStructuredCode(fullText)) {
          prettyBtn.hidden = true;
          return;
        }
        const pretty = isStructuredCodePretty(fullText);
        prettyBtn.hidden = false;
        prettyBtn.textContent = pretty ? '压缩单行' : '美化格式';
        prettyBtn.classList.toggle('is-active', pretty);
        prettyBtn.title = pretty
          ? '压缩回单行紧凑格式（支持 ⌘Z 撤销）'
          : '将单行 JSON / Dict 展开为标准多行缩进打印（支持 ⌘Z 撤销）';
        prettyBtn.setAttribute('aria-label', pretty ? '压缩单行' : '美化格式');
      };

      const scheduleFormatButtonCheck = () => {
        if (formatCheckTimer) clearTimeout(formatCheckTimer);
        const firstText = current.firstChild?.text ?? '';
        const ch = firstText.trimStart()[0];
        if (ch !== '{' && ch !== '[') {
          if (!prettyBtn.hidden) prettyBtn.hidden = true;
          return;
        }
        formatCheckTimer = setTimeout(() => {
          formatCheckTimer = undefined;
          syncFormatButtonState();
        }, 160);
      };

      prettyBtn.onmousedown = e => e.preventDefault();
      prettyBtn.onclick = event => {
        event.preventDefault();
        event.stopPropagation();
        const pos = typeof getPos === 'function' ? getPos() : undefined;
        if (typeof pos !== 'number' || editor.isDestroyed) return;
        const fullText = current.textContent;
        const pretty = isStructuredCodePretty(fullText);
        const nextText = pretty
          ? compactStructuredCode(fullText)
          : prettyFormatStructuredCode(fullText);
        if (!nextText || nextText === fullText) return;
        editor.view.dom.dispatchEvent(new CustomEvent(BEFORE_DISCRETE_EDIT_EVENT));
        const from = pos + 1;
        const to = pos + current.nodeSize - 1;
        editor.view.dispatch(editor.state.tr.insertText(nextText, from, to));
        syncFormatButtonState();
      };

      const wrapBtn = document.createElement('button');
      wrapBtn.type = 'button';
      wrapBtn.className = 'code-copy-button is-active';
      const syncWrapUi = () => {
        pre.dataset.wrap = softWrap ? 'true' : 'false';
        wrapBtn.textContent = softWrap ? '自动换行' : '横向滚动';
        wrapBtn.classList.toggle('is-active', softWrap);
        wrapBtn.title = softWrap
          ? '当前：自动换行 · 点击切换为横向滚动'
          : '当前：横向滚动 · 点击开启自动换行';
        wrapBtn.setAttribute('aria-label', softWrap ? '切换为横向滚动' : '开启自动换行');
      };
      wrapBtn.onmousedown = e => e.preventDefault();
      wrapBtn.onclick = event => {
        event.preventDefault();
        event.stopPropagation();
        softWrap = !softWrap;
        syncWrapUi();
      };

      const selectAllBtn = document.createElement('button');
      selectAllBtn.type = 'button';
      selectAllBtn.className = 'code-copy-button';
      selectAllBtn.textContent = '全选';
      selectAllBtn.title = '全选此代码块内容（⌘A）';
      selectAllBtn.setAttribute('aria-label', '全选代码');
      selectAllBtn.onmousedown = e => e.preventDefault();
      selectAllBtn.onclick = event => {
        event.preventDefault();
        event.stopPropagation();
        const pos = typeof getPos === 'function' ? getPos() : undefined;
        if (typeof pos !== 'number' || editor.isDestroyed) return;
        const from = pos + 1;
        const to = pos + current.nodeSize - 1;
        editor.view.dispatch(
          editor.state.tr.setSelection(TextSelection.create(editor.state.doc, from, to))
        );
        editor.view.focus();
      };

      const copyBtn = document.createElement('button');
      copyBtn.type = 'button';
      copyBtn.className = 'code-copy-button';
      copyBtn.textContent = '复制';
      copyBtn.title = '复制纯代码文本（粘贴到正文时作为普通文字，不会自动套代码块）';
      copyBtn.setAttribute('aria-label', '复制代码');
      copyBtn.onmousedown = e => e.preventDefault();
      copyBtn.onclick = event => {
        event.preventDefault();
        event.stopPropagation();
        const text = current.textContent;
        recordInternalCodeCopy(text);
        void writeClipboardText(text)
          .then(() => {
            copyBtn.textContent = '✓ 已复制';
            if (copyResetTimer) clearTimeout(copyResetTimer);
            copyResetTimer = setTimeout(() => {
              copyBtn.textContent = '复制';
            }, 1500);
          })
          .catch(() => {});
      };

      headerActions.append(prettyBtn, wrapBtn, selectAllBtn, copyBtn);
      header.append(langSelect, headerActions);

      const pre = document.createElement('pre');
      pre.spellcheck = false;
      pre.setAttribute('spellcheck', 'false');
      pre.setAttribute('autocorrect', 'off');
      pre.setAttribute('autocapitalize', 'off');
      const code = document.createElement('code');
      pre.append(code);
      syncWrapUi();

      const preview = document.createElement('section');
      preview.contentEditable = 'false';
      preview.hidden = true;
      const tools = document.createElement('div');
      const label = document.createElement('span');
      const actions = document.createElement('div');
      actions.className = 'widget-actions';

      const toggleSourceBtn = document.createElement('button');
      toggleSourceBtn.type = 'button';
      const syncCollapseUi = () => {
        const isWidget = isHtmlWidgetLanguage(String(current.attrs.language ?? ''));
        dom.classList.toggle('is-source-collapsed', isWidget && sourceCollapsed);
        toggleSourceBtn.hidden = !isWidget;
        toggleSourceBtn.textContent = sourceCollapsed ? '展开 HTML 源码' : '收起 HTML 源码';
      };
      toggleSourceBtn.onclick = event => {
        event.preventDefault();
        event.stopPropagation();
        userToggledCollapse = true;
        sourceCollapsed = !sourceCollapsed;
        syncCollapseUi();
      };

      const expandBtn = document.createElement('button');
      expandBtn.type = 'button';
      expandBtn.onclick = event => {
        event.preventDefault();
        event.stopPropagation();
        closeModal?.();
        const language = String(current.attrs.language ?? '');
        if (isMermaid(language)) closeModal = openDiagram(current.textContent);
        else if (isHtmlWidgetLanguage(language)) {
          closeModal = openWidgetFullscreen(current.textContent);
        }
      };

      actions.append(toggleSourceBtn, expandBtn);
      tools.append(label, actions);
      const surface = document.createElement('div');
      preview.append(tools, surface);
      dom.append(header, pre, preview);

      const ensureSelectHasLanguage = (lang: string) => {
        if (!lang) {
          langSelect.value = '';
          return;
        }
        const exists = Array.from(langSelect.options).some(opt => opt.value === lang);
        if (!exists) {
          const custom = document.createElement('option');
          custom.value = lang;
          custom.textContent = lang;
          langSelect.append(custom);
        }
        langSelect.value = lang;
      };

      const refresh = () => {
        const language = String(current.attrs.language ?? '');
        const mermaidActive = isMermaid(language);
        const widgetActive = isHtmlWidgetLanguage(language);
        const active = mermaidActive || widgetActive;

        // Fast path: when typing inside an ordinary code block whose language did not change,
        // skip all DOM attribute writes, string allocations, and classList mutations.
        if (!active && language === prevLanguage) {
          scheduleFormatButtonCheck();
          return;
        }

        prevLanguage = language;
        ensureSelectHasLanguage(language);
        pre.dataset.language = language;
        code.className = language ? 'language-' + language : '';
        syncFormatButtonState();

        preview.hidden = !active;
        dom.classList.toggle('has-diagram', mermaidActive);
        dom.classList.toggle('has-widget', widgetActive);
        if (widgetActive && !userToggledCollapse && current.nodeSize > 360) {
          sourceCollapsed = true;
        }
        if (!widgetActive) {
          sourceCollapsed = false;
        }
        syncCollapseUi();

        if (timer) clearTimeout(timer);
        if (!active) {
          diagram?.destroy();
          diagram = undefined;
          widget?.destroy();
          widget = undefined;
          surface.replaceChildren();
          return;
        }
        if (mermaidActive) {
          widget?.destroy();
          widget = undefined;
          preview.className = 'diagram-block diagram-editor-preview';
          tools.className = 'diagram-tools';
          surface.className = 'diagram-surface';
          label.textContent = 'Mermaid 实时预览';
          label.className = '';
          expandBtn.textContent = '放大图表';
          expandBtn.className = '';
          if (!diagram) diagram = attachDiagram(surface, current.textContent);
          else timer = setTimeout(() => diagram?.update(current.textContent), 150);
        } else {
          diagram?.destroy();
          diagram = undefined;
          preview.className = 'widget-block widget-editor-preview';
          tools.className = 'widget-tools';
          surface.className = 'widget-surface';
          label.textContent = '✦ 交互式组件实时预览';
          label.className = 'widget-badge';
          expandBtn.textContent = '全屏交互';
          expandBtn.className = 'widget-primary-btn';
          if (!widget) widget = attachWidget(surface, current.textContent);
          else timer = setTimeout(() => widget?.update(current.textContent), 320);
        }
      };
      refresh();
      return {
        dom,
        contentDOM: code,
        update(next) {
          if (next.type !== current.type) return false;
          if (next === current || (next.sameMarkup(current) && next.content.eq(current.content))) {
            current = next;
            return true;
          }
          current = next;
          refresh();
          return true;
        },
        stopEvent(event) {
          return (
            header.contains(event.target as globalThis.Node) ||
            preview.contains(event.target as globalThis.Node)
          );
        },
        ignoreMutation(mutation) {
          return mutation.type !== 'selection' && !code.contains(mutation.target);
        },
        destroy() {
          if (timer) clearTimeout(timer);
          if (formatCheckTimer) clearTimeout(formatCheckTimer);
          if (copyResetTimer) clearTimeout(copyResetTimer);
          diagram?.destroy();
          widget?.destroy();
          closeModal?.();
        },
      };
    };
  },
});
