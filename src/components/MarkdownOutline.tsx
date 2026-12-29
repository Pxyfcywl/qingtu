import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Hash,
  PanelLeftClose,
  PanelLeftOpen,
} from 'lucide-react';
import { Formula } from './RichContent';
import {
  collectParentOutlineIndices,
  filterVisibleOutlineItems,
  resolveDisplayedActiveOutlineIndex,
  type OutlineItem,
  type OutlineSegment,
} from '../domain/outline';

const WIDTH_STORAGE_KEY = 'qingtu-outline-width';
const NUMBERED_STORAGE_KEY = 'qingtu-outline-numbered';
const DEFAULT_OUTLINE_WIDTH = 252;
const MIN_OUTLINE_WIDTH = 188;
const MAX_OUTLINE_WIDTH = 440;

function readInitialWidth(): number {
  try {
    const raw = Number(localStorage.getItem(WIDTH_STORAGE_KEY));
    if (Number.isFinite(raw) && raw >= MIN_OUTLINE_WIDTH && raw <= MAX_OUTLINE_WIDTH) {
      return Math.round(raw);
    }
  } catch {
    // ignore storage errors
  }
  return DEFAULT_OUTLINE_WIDTH;
}

function readInitialNumbered(): boolean {
  try {
    return localStorage.getItem(NUMBERED_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

function renderSegments(segments: OutlineSegment[]) {
  return segments.map((seg, i) => {
    if (seg.kind === 'math') {
      return (
        <span key={i} className="outline-inline-math">
          <Formula latex={seg.latex} inline />
        </span>
      );
    }
    if (seg.kind === 'code') {
      return (
        <code key={i} className="outline-inline-code">
          {seg.text}
        </code>
      );
    }
    return <span key={i}>{seg.text}</span>;
  });
}

export function useOutlinePreferences() {
  const [width, setWidth] = useState(readInitialWidth);
  const [numbered, setNumbered] = useState(readInitialNumbered);

  const updateWidth = (next: number) => {
    const clamped = Math.round(Math.max(MIN_OUTLINE_WIDTH, Math.min(MAX_OUTLINE_WIDTH, next)));
    setWidth(clamped);
    try {
      localStorage.setItem(WIDTH_STORAGE_KEY, String(clamped));
    } catch {
      // ignore
    }
  };

  const toggleNumbered = () => {
    setNumbered(prev => {
      const next = !prev;
      try {
        localStorage.setItem(NUMBERED_STORAGE_KEY, next ? '1' : '0');
      } catch {
        // ignore
      }
      return next;
    });
  };

  return { width, updateWidth, resetWidth: () => updateWidth(DEFAULT_OUTLINE_WIDTH), numbered, toggleNumbered };
}

interface OutlineTreeListProps {
  items: OutlineItem[];
  activeIndex: number;
  numbered: boolean;
  collapsed: ReadonlySet<number>;
  onToggleFold: (index: number) => void;
  onJump: (index: number) => void;
  autoScrollActive?: boolean;
}

function OutlineTreeList({
  items,
  activeIndex,
  numbered,
  collapsed,
  onToggleFold,
  onJump,
  autoScrollActive = false,
}: OutlineTreeListProps) {
  const listRef = useRef<HTMLDivElement>(null);
  const visibleItems = useMemo(() => filterVisibleOutlineItems(items, collapsed), [items, collapsed]);
  const highlightedIndex = useMemo(
    () => resolveDisplayedActiveOutlineIndex(items, activeIndex, collapsed),
    [items, activeIndex, collapsed]
  );

  useEffect(() => {
    if (!autoScrollActive || highlightedIndex < 0 || !listRef.current) return;
    const activeEl = listRef.current.querySelector<HTMLElement>(`[data-outline-idx="${highlightedIndex}"]`);
    activeEl?.scrollIntoView({ block: 'nearest' });
  }, [autoScrollActive, highlightedIndex]);

  if (!items.length) {
    return <p className="outline-empty-hint">输入标题（如 ## 章节）后自动生成结构化大纲</p>;
  }

  return (
    <div ref={listRef} className="outline-tree-list">
      {visibleItems.map(item => {
        const isActive = item.index === highlightedIndex;
        const isFolded = collapsed.has(item.index);
        const tooltip = numbered ? `${item.sectionNumber} ${item.plainText}` : item.plainText;

        return (
          <div
            key={item.index}
            data-outline-idx={item.index}
            data-depth={item.depth}
            className={`outline-row depth-${Math.min(item.depth, 3)} ${isActive ? 'is-active' : ''}`}
            style={{ '--outline-depth': item.depth } as React.CSSProperties}
          >
            {item.hasChildren ? (
              <button
                type="button"
                className="outline-fold-btn"
                aria-label={isFolded ? `展开 ${item.plainText} 子章节` : `折叠 ${item.plainText} 子章节`}
                title={isFolded ? '展开子章节' : '折叠子章节'}
                onClick={e => {
                  e.stopPropagation();
                  onToggleFold(item.index);
                }}
              >
                {isFolded ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
              </button>
            ) : (
              <span className="outline-fold-spacer" aria-hidden="true" />
            )}
            <button
              type="button"
              className="outline-item-btn"
              aria-label={item.plainText}
              aria-current={isActive ? 'location' : undefined}
              title={tooltip}
              onClick={() => onJump(item.index)}
            >
              {numbered && (
                <span className="outline-num" aria-hidden="true">
                  {item.sectionNumber}
                </span>
              )}
              <span className="outline-item-label">{renderSegments(item.segments)}</span>
            </button>
          </div>
        );
      })}
    </div>
  );
}

export function DockedMarkdownOutline({
  items,
  activeIndex,
  progress,
  numbered,
  onToggleNumbered,
  onCollapseToRail,
  onJump,
  onResizeWidth,
  onResetWidth,
}: {
  items: OutlineItem[];
  activeIndex: number;
  progress: number;
  numbered: boolean;
  onToggleNumbered: () => void;
  onCollapseToRail: () => void;
  onJump: (index: number) => void;
  onResizeWidth: (nextWidth: number) => void;
  onResetWidth: () => void;
}) {
  const asideRef = useRef<HTMLElement>(null);
  const [collapsed, setCollapsed] = useState<Set<number>>(() => new Set());
  const parentIndices = useMemo(() => collectParentOutlineIndices(items), [items]);
  const hasAnyFolded = useMemo(() => parentIndices.some(idx => collapsed.has(idx)), [parentIndices, collapsed]);

  const toggleFold = (index: number) => {
    setCollapsed(prev => {
      const next = new Set(prev);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });
  };

  const toggleAllFolds = () => {
    if (hasAnyFolded) setCollapsed(new Set());
    else setCollapsed(new Set(parentIndices));
  };

  const beginDragResize = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    const handle = event.currentTarget;
    handle.setPointerCapture(event.pointerId);
    const startX = event.clientX;
    const startWidth = asideRef.current?.getBoundingClientRect().width ?? DEFAULT_OUTLINE_WIDTH;

    const onMove = (e: PointerEvent) => {
      onResizeWidth(startWidth + (e.clientX - startX));
    };
    const onEnd = () => {
      handle.removeEventListener('pointermove', onMove);
      handle.removeEventListener('pointerup', onEnd);
      handle.removeEventListener('pointercancel', onEnd);
    };
    handle.addEventListener('pointermove', onMove);
    handle.addEventListener('pointerup', onEnd);
    handle.addEventListener('pointercancel', onEnd);
  };

  return (
    <aside ref={asideRef} className="markdown-outline" aria-label="本文大纲">
      <header className="outline-header">
        <div className="outline-heading-group">
          <h2>本文大纲</h2>
          {items.length > 0 && (
            <span className="outline-meta-pill" title={`共 ${items.length} 个章节 · 当前阅读进度 ${progress}%`}>
              {progress > 0 ? `${progress}%` : `${items.length}`}
            </span>
          )}
        </div>
        <div className="outline-toolbar">
          <button
            type="button"
            className={`outline-tool-btn ${numbered ? 'is-active' : ''}`}
            aria-label="切换自动章节编号"
            aria-pressed={numbered}
            title={numbered ? '隐藏论文式自动章节编号' : '显示论文式自动章节编号 (1 / 1.1 / 1.2.1)'}
            onClick={onToggleNumbered}
          >
            <Hash size={13} />
          </button>
          {parentIndices.length > 0 && (
            <button
              type="button"
              className="outline-tool-btn"
              aria-label={hasAnyFolded ? '展开全部子章节' : '收起全部子章节'}
              title={hasAnyFolded ? '展开全部子章节' : '一键收起子章节（只看主干大章）'}
              onClick={toggleAllFolds}
            >
              {hasAnyFolded ? <ChevronsUpDown size={13} /> : <ChevronsDownUp size={13} />}
            </button>
          )}
          <button
            type="button"
            className="outline-tool-btn"
            aria-label="收起为悬浮进度刻度"
            title="收起侧栏为极简悬浮刻度（把全宽留给正文与大表）"
            onClick={onCollapseToRail}
          >
            <PanelLeftClose size={13} />
          </button>
        </div>
      </header>

      <OutlineTreeList
        items={items}
        activeIndex={activeIndex}
        numbered={numbered}
        collapsed={collapsed}
        onToggleFold={toggleFold}
        onJump={onJump}
        autoScrollActive
      />

      <div
        className="outline-resizer"
        role="separator"
        aria-orientation="vertical"
        aria-label="调整大纲栏宽度"
        title="拖动调整大纲宽度 · 双击恢复默认宽度"
        onPointerDown={beginDragResize}
        onDoubleClick={onResetWidth}
      />
    </aside>
  );
}

export function FloatingOutlineRail({
  items,
  activeIndex,
  progress,
  numbered,
  onToggleNumbered,
  onPinSidebar,
  onJump,
}: {
  items: OutlineItem[];
  activeIndex: number;
  progress: number;
  numbered: boolean;
  onToggleNumbered: () => void;
  onPinSidebar: () => void;
  onJump: (index: number) => void;
}) {
  const [hovered, setHovered] = useState(false);
  const [collapsed, setCollapsed] = useState<Set<number>>(() => new Set());
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => {
    if (closeTimer.current) clearTimeout(closeTimer.current);
  }, []);

  if (!items.length) return null;

  const openCard = () => {
    if (closeTimer.current) {
      clearTimeout(closeTimer.current);
      closeTimer.current = null;
    }
    setHovered(true);
  };

  const scheduleClose = () => {
    if (closeTimer.current) clearTimeout(closeTimer.current);
    closeTimer.current = setTimeout(() => setHovered(false), 160);
  };

  const toggleFold = (index: number) => {
    setCollapsed(prev => {
      const next = new Set(prev);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });
  };

  const tickItems = items.length > 28 ? items.filter(it => it.depth <= 1).slice(0, 28) : items;

  return (
    <div
      className="markdown-outline-rail-zone"
      onMouseEnter={openCard}
      onMouseLeave={scheduleClose}
    >
      <div className="markdown-outline-rail" aria-label="悬浮章节刻度条" title="悬停展开悬浮目录">
        <div className="outline-rail-ticks">
          {tickItems.map(item => {
            const isAct = item.index === activeIndex;
            return (
              <button
                key={item.index}
                type="button"
                className={`outline-rail-tick depth-${Math.min(item.depth, 2)} ${isAct ? 'is-active' : ''}`}
                aria-label={`定位到 ${item.plainText}`}
                title={item.plainText}
                onClick={() => onJump(item.index)}
              />
            );
          })}
        </div>
        {progress > 0 && <span className="outline-rail-progress">{progress}%</span>}
      </div>

      {hovered && (
        <div className="markdown-outline-popover" role="region" aria-label="悬浮本文大纲">
          <header className="outline-header">
            <div className="outline-heading-group">
              <strong>本文大纲</strong>
              <span className="outline-meta-pill">{progress > 0 ? `${progress}%` : `${items.length}`}</span>
            </div>
            <div className="outline-toolbar">
              <button
                type="button"
                className={`outline-tool-btn ${numbered ? 'is-active' : ''}`}
                aria-label="切换自动章节编号"
                aria-pressed={numbered}
                title={numbered ? '隐藏自动章节编号' : '显示自动章节编号 (1 / 1.1)'}
                onClick={onToggleNumbered}
              >
                <Hash size={13} />
              </button>
              <button
                type="button"
                className="outline-tool-btn"
                aria-label="固定大纲侧栏"
                title="固定为常驻左侧大纲栏"
                onClick={onPinSidebar}
              >
                <PanelLeftOpen size={13} />
              </button>
            </div>
          </header>
          <OutlineTreeList
            items={items}
            activeIndex={activeIndex}
            numbered={numbered}
            collapsed={collapsed}
            onToggleFold={toggleFold}
            onJump={idx => {
              onJump(idx);
              setHovered(false);
            }}
          />
        </div>
      )}
    </div>
  );
}
