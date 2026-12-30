import { describe, it, expect, beforeEach } from 'vitest';
import {
  MAX_PDF_META_CACHE,
  MAX_WORKSPACE_SESSIONS,
  clearAllWorkspaceSessions,
  computePdfScrollAnchor,
  getCachedPdfMeta,
  getCardScrollTop,
  getMarkdownSession,
  getPdfSession,
  getPresentationPageSession,
  getWorkspaceSessionCounts,
  makeNodeSessionKey,
  resolvePdfTargetScrollTop,
  resolveRestoredScrollTop,
  saveMarkdownSession,
  savePdfSession,
  setCachedPdfMeta,
  setCardScrollTop,
  setPresentationPageSession,
} from '../src/domain/workspace-session';

function buildMockPdfMetrics(pageCount: number, pageHeight: number) {
  let top = 26;
  const gap = 20;
  return Array.from({ length: pageCount }, (_, i) => {
    const item = { page: i + 1, height: pageHeight, top };
    top += pageHeight + gap;
    return item;
  });
}

describe('跨标签阅读与编辑位置会话保持', () => {
  beforeEach(() => {
    clearAllWorkspaceSessions();
  });

  it('PDF 翻到第 75 页切走再切回（含无导航栏收起状态或窗口宽度变化）仍精准还原至第 75 页对应段落偏移', () => {
    const key = makeNodeSessionKey('doc-1', 'pdf-node-1');
    const metricsWide = buildMockPdfMetrics(120, 1100);
    const totalHeightWide = metricsWide.at(-1)!.top + 1100 + 26;
    const clientHeight = 820;

    // 模拟用户在第 75 页向下阅读了 35% 的页内高度
    const page75 = metricsWide[74];
    const userScrollTop = Math.round(page75.top - 16 + 0.35 * page75.height);
    const anchor = computePdfScrollAnchor(metricsWide, userScrollTop, clientHeight, totalHeightWide);
    expect(anchor.page).toBe(75);
    expect(anchor.pageOffsetRatio).toBeCloseTo(0.35, 2);

    savePdfSession(key, anchor);
    // 模拟收起左侧目录（无导航栏）或挂载时更新 UI 偏好，绝不会覆盖已保存的第 75 页与页内偏移
    savePdfSession(key, { sidebarOpen: false, fitWidth: true });

    const saved = getPdfSession(key)!;
    expect(saved.page).toBe(75);
    expect(saved.sidebarOpen).toBe(false);
    expect(saved.pageOffsetRatio).toBeCloseTo(0.35, 2);

    // 相同视口宽度切回：像素级一致还原
    const restoredSameWidth = resolvePdfTargetScrollTop(
      metricsWide,
      saved,
      clientHeight,
      totalHeightWide
    );
    expect(Math.abs(restoredSameWidth - userScrollTop)).toBeLessThanOrEqual(2);

    // 即使切回时窗口或分屏宽度改变（单页高度变为 880px），依然精准落在第 75 页 35% 处！
    const metricsNarrow = buildMockPdfMetrics(120, 880);
    const totalHeightNarrow = metricsNarrow.at(-1)!.top + 880 + 26;
    const restoredResized = resolvePdfTargetScrollTop(
      metricsNarrow,
      saved,
      clientHeight,
      totalHeightNarrow
    );
    const reAnchored = computePdfScrollAnchor(
      metricsNarrow,
      restoredResized,
      clientHeight,
      totalHeightNarrow
    );
    expect(reAnchored.page).toBe(75);
    expect(reAnchored.pageOffsetRatio).toBeCloseTo(0.35, 2);
  });

  it('Markdown 全页编辑在即时编辑、源码与分屏三模式下独立记忆滚动位置、选区与大纲收起状态', () => {
    const key = makeNodeSessionKey('doc-1', 'md-card-1');
    saveMarkdownSession(key, {
      mode: 'rich',
      outlineVisible: false,
      activeHeadingIndex: 28,
      readingProgress: 75,
      richScrollTop: 7420,
      richScrollRatio: 0.75,
      richSelectionFrom: 4820,
      richSelectionTo: 4836,
    });

    // 切换视图模式或更新其它字段不会冲掉已记录的 richScrollTop
    saveMarkdownSession(key, {
      mode: 'split',
      sourceScrollTop: 6810,
      sourceScrollRatio: 0.74,
      sourceSelectionStart: 5100,
      sourceSelectionEnd: 5120,
      splitPreviewScrollTop: 7390,
      splitPreviewScrollRatio: 0.75,
    });

    const session = getMarkdownSession(key)!;
    expect(session.mode).toBe('split');
    expect(session.outlineVisible).toBe(false);
    expect(session.richScrollTop).toBe(7420);
    expect(session.richSelectionFrom).toBe(4820);
    expect(session.sourceScrollTop).toBe(6810);
    expect(session.splitPreviewScrollTop).toBe(7390);

    // 精确像素优先，容器高度缩小时按比例平滑回退
    expect(resolveRestoredScrollTop(7420, 0.75, 10800, 800)).toBe(7420);
    expect(resolveRestoredScrollTop(7420, 0.75, 6800, 800)).toBe(4500);
  });

  it('记忆画布卡片滚动与幻灯片页码，并对会话表与 PDF 元数据缓存严格执行 LRU 容量上限', () => {
    setCardScrollTop('doc-1:card-a', 380);
    setPresentationPageSession('doc-1:card:card-a', 74);
    expect(getCardScrollTop('doc-1:card-a')).toBe(380);
    expect(getPresentationPageSession('doc-1:card:card-a')).toBe(74);

    for (let i = 0; i < MAX_WORKSPACE_SESSIONS + 10; i++) {
      savePdfSession(`doc:pdf-${i}`, { page: i + 1 });
    }
    for (let i = 0; i < MAX_PDF_META_CACHE + 4; i++) {
      setCachedPdfMeta(`asset-${i}`, { baseSizes: [{ width: 600, height: 800 }], outline: [] });
    }

    const counts = getWorkspaceSessionCounts();
    expect(counts.pdf).toBe(MAX_WORKSPACE_SESSIONS);
    expect(counts.pdfMeta).toBe(MAX_PDF_META_CACHE);
    expect(getPdfSession('doc:pdf-0')).toBeUndefined();
    expect(getPdfSession(`doc:pdf-${MAX_WORKSPACE_SESSIONS + 9}`)?.page).toBe(
      MAX_WORKSPACE_SESSIONS + 10
    );
    expect(getCachedPdfMeta('asset-0')).toBeUndefined();
    expect(getCachedPdfMeta(`asset-${MAX_PDF_META_CACHE + 3}`)).toBeDefined();
  });
});
