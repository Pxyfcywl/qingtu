import { getDocument, GlobalWorkerOptions, TextLayer, type PDFDocumentProxy, type PDFPageProxy } from 'pdfjs-dist';

GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).toString();

export { TextLayer, type PDFDocumentProxy, type PDFPageProxy };

export async function loadPdfDocument(url: string, signal?: AbortSignal): Promise<PDFDocumentProxy> {
  signal?.throwIfAborted();
  const response = await fetch(url, { signal, cache: 'no-store' });
  if (!response.ok) throw new Error('无法读取本地 PDF 文件');
  const bytes = new Uint8Array(await response.arrayBuffer());
  signal?.throwIfAborted();
  const task = getDocument({
    data: bytes,
    cMapUrl: '/pdfjs/cmaps/',
    cMapPacked: true,
    standardFontDataUrl: '/pdfjs/standard_fonts/',
    isEvalSupported: false,
  });
  const onAbort = () => { void task.destroy(); };
  signal?.addEventListener('abort', onAbort, { once: true });
  try {
    const doc = await task.promise;
    if (signal?.aborted) {
      await doc.destroy();
      signal.throwIfAborted();
    }
    return doc;
  } finally {
    signal?.removeEventListener('abort', onAbort);
  }
}

export async function extractPdfMetadata(
  url: string,
  signal: AbortSignal
): Promise<{ width: number; height: number; pageCount: number; posterBytes?: number[] }> {
  const doc = await loadPdfDocument(url, signal);
  try {
    const pageCount = doc.numPages;
    const page = await doc.getPage(1);
    signal.throwIfAborted();
    const baseViewport = page.getViewport({ scale: 1 });
    const width = Math.max(1, Math.round(baseViewport.width));
    const height = Math.max(1, Math.round(baseViewport.height));
    let posterBytes: number[] | undefined;
    try {
      const ratio = Math.min(2, 512 / Math.max(width, height));
      const viewport = page.getViewport({ scale: ratio });
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.min(512, Math.round(viewport.width)));
      canvas.height = Math.max(1, Math.min(512, Math.round(viewport.height)));
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, canvas, viewport }).promise;
      signal.throwIfAborted();
      const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'));
      if (blob) {
        posterBytes = Array.from(new Uint8Array(await blob.arrayBuffer()));
      }
    } catch {
      /* PDF remains readable even if cover rasterization fails. */
    } finally {
      page.cleanup();
    }
    return { width, height, pageCount, ...(posterBytes ? { posterBytes } : {}) };
  } finally {
    await doc.destroy();
  }
}
