export type MarkdownViewMode = 'rich' | 'source' | 'split';

export interface NetworkViewSession {
  focusId: string;
  inspectedId?: string;
  pinnedIds?: string[];
  camX?: number;
  camY?: number;
  zoom?: number;
  prevFocusId: string | null;
  treeOpen: boolean;
  collapsedTreeIds: string[];
  drawerOpen: boolean;
}

export interface PdfReadingSession {
  page: number;
  pageOffsetRatio: number;
  scrollRatio: number;
  scale: number;
  fitWidth: boolean;
  sidebarOpen: boolean;
  sidebarTab: 'outline' | 'pages';
}

export interface PdfCachedMeta {
  baseSizes: { width: number; height: number }[];
  outline: { title: string; page: number; level: number }[];
}

export interface MarkdownEditingSession {
  mode: MarkdownViewMode;
  outlineVisible: boolean;
  activeHeadingIndex: number;
  readingProgress: number;
  richScrollTop: number;
  richScrollRatio: number;
  richSelectionFrom: number | null;
  richSelectionTo: number | null;
  sourceScrollTop: number;
  sourceScrollRatio: number;
  sourceSelectionStart: number;
  sourceSelectionEnd: number;
  splitPreviewScrollTop: number;
  splitPreviewScrollRatio: number;
}

export const MAX_WORKSPACE_SESSIONS = 64;
export const MAX_PDF_META_CACHE = 8;

function setBoundedLru<K, V>(map: Map<K, V>, key: K, value: V, limit: number): void {
  if (map.has(key)) map.delete(key);
  map.set(key, value);
  while (map.size > limit) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
}

function getBoundedLru<K, V>(map: Map<K, V>, key: K): V | undefined {
  const value = map.get(key);
  if (value === undefined) return undefined;
  map.delete(key);
  map.set(key, value);
  return value;
}

const pdfSessions = new Map<string, PdfReadingSession>();
const pdfMetaCache = new Map<string, PdfCachedMeta>();
const markdownSessions = new Map<string, MarkdownEditingSession>();
const cardScrollSessions = new Map<string, number>();
const presentationPageSessions = new Map<string, number>();
const networkSessions = new Map<string, NetworkViewSession>();

export function makeNodeSessionKey(documentId: string | undefined, nodeId: string): string {
  return `${documentId ?? 'default'}:${nodeId}`;
}

// ---- PDF Reading Session & Page-Anchor Offset Math ----

export function getPdfSession(key: string): PdfReadingSession | undefined {
  return getBoundedLru(pdfSessions, key);
}

export function savePdfSession(
  key: string,
  patch: Partial<PdfReadingSession>
): PdfReadingSession {
  const prev = pdfSessions.get(key);
  const next: PdfReadingSession = {
    page: patch.page ?? prev?.page ?? 1,
    pageOffsetRatio: patch.pageOffsetRatio ?? prev?.pageOffsetRatio ?? 0,
    scrollRatio: patch.scrollRatio ?? prev?.scrollRatio ?? 0,
    scale: patch.scale ?? prev?.scale ?? 1.25,
    fitWidth: patch.fitWidth ?? prev?.fitWidth ?? true,
    sidebarOpen: patch.sidebarOpen ?? prev?.sidebarOpen ?? true,
    sidebarTab: patch.sidebarTab ?? prev?.sidebarTab ?? 'outline',
  };
  setBoundedLru(pdfSessions, key, next, MAX_WORKSPACE_SESSIONS);
  return next;
}

export function computePdfScrollAnchor(
  metrics: readonly { page: number; height: number; top: number }[],
  scrollTop: number,
  clientHeight: number,
  scrollHeight: number
): { page: number; pageOffsetRatio: number; scrollRatio: number } {
  if (!metrics.length) {
    return { page: 1, pageOffsetRatio: 0, scrollRatio: 0 };
  }
  const probeY = scrollTop + clientHeight * 0.32;
  let activeMetric = metrics[0];
  for (let i = 0; i < metrics.length; i++) {
    if (metrics[i].top <= probeY) activeMetric = metrics[i];
    else break;
  }
  const rawOffset = (scrollTop - (activeMetric.top - 16)) / Math.max(1, activeMetric.height);
  const pageOffsetRatio = Math.max(-0.5, Math.min(1, rawOffset));
  const maxScroll = Math.max(1, scrollHeight - clientHeight);
  const scrollRatio = Math.max(0, Math.min(1, scrollTop / maxScroll));
  return {
    page: activeMetric.page,
    pageOffsetRatio,
    scrollRatio,
  };
}

export function resolvePdfTargetScrollTop(
  metrics: readonly { page: number; height: number; top: number }[],
  session: Pick<PdfReadingSession, 'page' | 'pageOffsetRatio' | 'scrollRatio'>,
  clientHeight: number,
  scrollHeight: number
): number {
  if (!metrics.length) return 0;
  const maxScroll = Math.max(0, scrollHeight - clientHeight);
  const clampedPage = Math.max(1, Math.min(metrics.length, Math.floor(session.page || 1)));
  if (clampedPage === 1 && session.pageOffsetRatio <= 0 && session.scrollRatio <= 0) {
    return 0;
  }
  const metric = metrics[clampedPage - 1];
  const target = Math.round(metric.top - 16 + session.pageOffsetRatio * metric.height);
  return Math.max(0, Math.min(maxScroll, target));
}

export function getCachedPdfMeta(assetId: string): PdfCachedMeta | undefined {
  return getBoundedLru(pdfMetaCache, assetId);
}

export function setCachedPdfMeta(assetId: string, meta: PdfCachedMeta): void {
  setBoundedLru(pdfMetaCache, assetId, meta, MAX_PDF_META_CACHE);
}

// ---- Markdown Full-Page Editing Session ----

export function defaultMarkdownSession(): MarkdownEditingSession {
  return {
    mode: 'rich',
    outlineVisible: true,
    activeHeadingIndex: 0,
    readingProgress: 0,
    richScrollTop: 0,
    richScrollRatio: 0,
    richSelectionFrom: null,
    richSelectionTo: null,
    sourceScrollTop: 0,
    sourceScrollRatio: 0,
    sourceSelectionStart: 0,
    sourceSelectionEnd: 0,
    splitPreviewScrollTop: 0,
    splitPreviewScrollRatio: 0,
  };
}

export function getMarkdownSession(key: string): MarkdownEditingSession | undefined {
  return getBoundedLru(markdownSessions, key);
}

export function saveMarkdownSession(
  key: string,
  patch: Partial<MarkdownEditingSession>
): MarkdownEditingSession {
  const prev = markdownSessions.get(key) ?? defaultMarkdownSession();
  const next: MarkdownEditingSession = {
    ...prev,
    ...patch,
  };
  setBoundedLru(markdownSessions, key, next, MAX_WORKSPACE_SESSIONS);
  return next;
}

export function resolveRestoredScrollTop(
  savedScrollTop: number,
  savedScrollRatio: number,
  scrollHeight: number,
  clientHeight: number
): number {
  const maxScroll = Math.max(0, scrollHeight - clientHeight);
  if (maxScroll <= 0) return 0;
  if (savedScrollTop > 0 && savedScrollTop <= maxScroll + 48) {
    return Math.min(maxScroll, Math.round(savedScrollTop));
  }
  if (savedScrollRatio > 0) {
    return Math.min(maxScroll, Math.round(savedScrollRatio * maxScroll));
  }
  return 0;
}

// ---- Canvas Card & Presentation Slide Session ----

export function getCardScrollTop(key: string): number {
  return getBoundedLru(cardScrollSessions, key) ?? 0;
}

export function setCardScrollTop(key: string, scrollTop: number): void {
  setBoundedLru(cardScrollSessions, key, Math.max(0, Math.round(scrollTop)), MAX_WORKSPACE_SESSIONS);
}

export function getPresentationPageSession(key: string): number {
  return getBoundedLru(presentationPageSessions, key) ?? 0;
}

export function setPresentationPageSession(key: string, pageIndex: number): void {
  setBoundedLru(
    presentationPageSessions,
    key,
    Math.max(0, Math.floor(pageIndex)),
    MAX_WORKSPACE_SESSIONS
  );
}

export function getNetworkViewSession(docId: string): NetworkViewSession | undefined {
  return getBoundedLru(networkSessions, docId);
}

export function saveNetworkViewSession(
  docId: string,
  patch: Partial<NetworkViewSession>
): NetworkViewSession {
  const prev = networkSessions.get(docId);
  const next: NetworkViewSession = {
    focusId: patch.focusId ?? prev?.focusId ?? '',
    inspectedId: patch.inspectedId ?? prev?.inspectedId,
    pinnedIds: patch.pinnedIds ?? prev?.pinnedIds ?? [],
    camX: patch.camX ?? prev?.camX,
    camY: patch.camY ?? prev?.camY,
    zoom: patch.zoom ?? prev?.zoom,
    prevFocusId: patch.prevFocusId !== undefined ? patch.prevFocusId : (prev?.prevFocusId ?? null),
    treeOpen: patch.treeOpen ?? prev?.treeOpen ?? true,
    collapsedTreeIds: patch.collapsedTreeIds ?? prev?.collapsedTreeIds ?? [],
    drawerOpen: patch.drawerOpen ?? prev?.drawerOpen ?? true,
  };
  setBoundedLru(networkSessions, docId, next, MAX_WORKSPACE_SESSIONS);
  return next;
}

export function clearAllWorkspaceSessions(): void {
  pdfSessions.clear();
  pdfMetaCache.clear();
  markdownSessions.clear();
  cardScrollSessions.clear();
  presentationPageSessions.clear();
  networkSessions.clear();
}

export function getWorkspaceSessionCounts(): {
  pdf: number;
  pdfMeta: number;
  markdown: number;
  card: number;
  presentation: number;
  network: number;
} {
  return {
    pdf: pdfSessions.size,
    pdfMeta: pdfMetaCache.size,
    markdown: markdownSessions.size,
    card: cardScrollSessions.size,
    presentation: presentationPageSessions.size,
    network: networkSessions.size,
  };
}
