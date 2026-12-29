import { Table } from '@tiptap/extension-table';
import { mergeAttributes } from '@tiptap/core';
import type { Node as PmNode } from '@tiptap/pm/model';

export const MIN_FLAT_TABLE_SCALE = 0.62;

export function computeFlatTableScale(
  availableWidth: number,
  naturalWidth: number,
  minScale = MIN_FLAT_TABLE_SCALE
): number {
  if (availableWidth <= 0 || naturalWidth <= 0 || naturalWidth <= availableWidth + 1) {
    return 1;
  }
  return Math.max(minScale, Math.min(1, availableWidth / naturalWidth));
}

export function installFlatTableAutoScaler(
  wrapper: HTMLElement,
  stage: HTMLElement,
  table: HTMLTableElement,
  isFlat: () => boolean
): () => void {
  let raf = 0;
  let lastSignature = '';

  const reset = () => {
    if (lastSignature === 'normal') return;
    lastSignature = 'normal';
    wrapper.style.removeProperty('--table-avail-width');
    stage.style.width = '';
    stage.style.height = '';
    table.style.transform = '';
    table.style.transformOrigin = '';
  };

  const update = () => {
    if (!wrapper.isConnected || !table.isConnected) return;
    if (!isFlat()) {
      reset();
      return;
    }
    const avail = wrapper.clientWidth;
    if (avail <= 0) return;
    wrapper.style.setProperty('--table-avail-width', `${avail}px`);

    const naturalW = table.offsetWidth;
    const naturalH = table.offsetHeight;
    if (naturalW <= 0 || naturalH <= 0) return;

    const scale = computeFlatTableScale(avail, naturalW);
    const sig = `${avail}|${naturalW}|${naturalH}|${scale.toFixed(4)}`;
    if (sig === lastSignature) return;
    lastSignature = sig;

    if (scale >= 0.999) {
      stage.style.width = '';
      stage.style.height = '';
      table.style.transform = '';
      table.style.transformOrigin = '';
    } else {
      const scaledW = Math.min(Math.ceil(naturalW * scale), naturalW);
      const scaledH = Math.ceil(naturalH * scale);
      table.style.transformOrigin = 'top left';
      table.style.transform = `scale(${scale.toFixed(4)})`;
      stage.style.width = `${scale > MIN_FLAT_TABLE_SCALE + 0.001 ? Math.min(avail, scaledW) : scaledW}px`;
      stage.style.height = `${scaledH}px`;
    }
  };

  const schedule = () => {
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(update);
  };

  schedule();

  const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(schedule) : null;
  ro?.observe(wrapper);
  ro?.observe(table);

  if (typeof document !== 'undefined' && 'fonts' in document) {
    void document.fonts.ready.then(schedule).catch(() => {});
  }

  return () => {
    cancelAnimationFrame(raf);
    ro?.disconnect();
  };
}

function syncColGroup(node: PmNode, colgroup: HTMLTableColElement, cellMinWidth: number): void {
  const firstRow = node.firstChild;
  if (!firstRow) {
    colgroup.replaceChildren();
    return;
  }
  const cols: HTMLElement[] = [];
  for (let i = 0; i < firstRow.childCount; i++) {
    const cell = firstRow.child(i);
    const colspan = Number(cell.attrs.colspan ?? 1) || 1;
    const colwidth = Array.isArray(cell.attrs.colwidth) ? (cell.attrs.colwidth as number[]) : null;
    for (let j = 0; j < colspan; j++) {
      const col = document.createElement('col');
      const w = colwidth?.[j];
      if (w && w > 0) col.style.width = `${Math.max(w, cellMinWidth)}px`;
      cols.push(col);
    }
  }
  colgroup.replaceChildren(...cols);
}

export const QingtuTable = Table.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      flat: {
        default: false,
        parseHTML: element => element.getAttribute('data-flat') === 'true',
        renderHTML: attributes => (attributes.flat ? { 'data-flat': 'true' } : {}),
      },
    };
  },
  addNodeView() {
    const cellMinWidth = this.options.cellMinWidth ?? 25;
    return ({ node, getPos, view, HTMLAttributes }) => {
      let current = node;

      const shell = document.createElement('div');
      shell.className = 'table-shell';

      const tools = document.createElement('div');
      tools.className = 'table-floating-tools';
      tools.contentEditable = 'false';

      const toggleBtn = document.createElement('button');
      toggleBtn.type = 'button';
      toggleBtn.className = 'table-flat-toggle';
      tools.append(toggleBtn);

      const wrapper = document.createElement('div');
      wrapper.className = 'tableWrapper';

      const stage = document.createElement('div');
      stage.className = 'table-scale-stage';

      const table = document.createElement('table');
      const merged = mergeAttributes(this.options.HTMLAttributes, HTMLAttributes);
      for (const [k, v] of Object.entries(merged)) {
        if (v !== undefined && v !== null && k !== 'data-flat') {
          table.setAttribute(k, String(v));
        }
      }

      const colgroup = document.createElement('colgroup') as unknown as HTMLTableColElement;
      const tbody = document.createElement('tbody');
      table.append(colgroup, tbody);
      stage.append(table);
      wrapper.append(stage);
      shell.append(tools, wrapper);

      const syncUi = () => {
        const flat = Boolean(current.attrs.flat);
        shell.dataset.flat = String(flat);
        table.toggleAttribute('data-flat', flat);
        if (flat) table.setAttribute('data-flat', 'true');
        toggleBtn.classList.toggle('is-active', flat);
        toggleBtn.textContent = flat ? '✓ 已扁平化' : '⇄ 扁平化';
        toggleBtn.title = flat
          ? '当前：单栏一行紧凑展示（超宽自动等比微缩）· 点击恢复常规换行'
          : '点击开启扁平化：每栏一行写完（保留手动换行）并自动适配一屏宽度';
        toggleBtn.setAttribute('aria-pressed', String(flat));
        syncColGroup(current, colgroup, cellMinWidth);
      };

      syncUi();
      let disposeScaler = installFlatTableAutoScaler(wrapper, stage, table, () => Boolean(current.attrs.flat));

      toggleBtn.addEventListener('mousedown', e => {
        e.preventDefault();
        e.stopPropagation();
      });
      toggleBtn.addEventListener('click', e => {
        e.preventDefault();
        e.stopPropagation();
        const pos = typeof getPos === 'function' ? getPos() : undefined;
        if (typeof pos !== 'number') return;
        const nextFlat = !current.attrs.flat;
        view.dispatch(
          view.state.tr.setNodeMarkup(pos, undefined, {
            ...current.attrs,
            flat: nextFlat,
          })
        );
      });

      return {
        dom: shell,
        contentDOM: tbody,
        ignoreMutation(mutation) {
          return (
            mutation.type === 'attributes' &&
            (mutation.target === shell ||
              mutation.target === wrapper ||
              mutation.target === stage ||
              mutation.target === table ||
              tools.contains(mutation.target))
          ) || tools.contains(mutation.target);
        },
        update(nextNode) {
          if (nextNode.type !== current.type) return false;
          const prevFlat = Boolean(current.attrs.flat);
          current = nextNode;
          syncUi();
          if (Boolean(nextNode.attrs.flat) !== prevFlat) {
            disposeScaler();
            disposeScaler = installFlatTableAutoScaler(wrapper, stage, table, () => Boolean(current.attrs.flat));
          }
          return true;
        },
        destroy() {
          disposeScaler();
        },
      };
    };
  },
});
