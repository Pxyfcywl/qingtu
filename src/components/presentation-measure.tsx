import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { PresentationBodyView } from './PresentationBodyView';
import { fitPresentationWideElements } from './presentation-fit';
import type { RichNode } from '../domain/types';
import {
  getSlideSize,
  type MeasureLayoutHint,
  type SlideAspect,
} from '../domain/presentation';

const frame = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()));

let lazyModulesReady = false;
const warmLazyPresentationChunks = Promise.all([
  import('./Formula'),
  import('./CodeBlock'),
])
  .then(() => {
    lazyModulesReady = true;
  })
  .catch(() => {
    lazyModulesReady = true;
  });

function hasAsyncPendingContent(host: HTMLElement): boolean {
  if (
    host.querySelector(
      '[data-content-loading=true],.media-placeholder,[data-media-loading=true]'
    )
  ) {
    return true;
  }
  const images = host.querySelectorAll<HTMLImageElement>('img');
  for (let i = 0; i < images.length; i++) {
    if (!images[i].complete) return true;
  }
  const diagrams = host.querySelectorAll<HTMLElement>('.diagram-block');
  for (let i = 0; i < diagrams.length; i++) {
    if (!diagrams[i].querySelector('svg,.diagram-error')) return true;
  }
  const formulas = host.querySelectorAll<HTMLElement>('.math-block,.math-inline');
  for (let i = 0; i < formulas.length; i++) {
    if (!formulas[i].querySelector('.katex,.katex-error')) return true;
  }
  return false;
}

export function presentationMeasurer(
  signal: AbortSignal,
  aspect: SlideAspect = '16:9'
) {
  const dims = getSlideSize(aspect);
  const host = document.createElement('div');
  host.className = 'presentation-measure presentation-body';
  host.dataset.aspect = aspect;
  host.style.width = dims.bodyWidth + 'px';
  host.style.setProperty('--slide-body-height', `${dims.bodyHeight}px`);
  host.setAttribute('aria-hidden', 'true');
  host.inert = true;
  document.body.append(host);
  const root = createRoot(host);
  let disposed = false;
  let firstAsyncWait = true;
  let lastYieldAt = performance.now();

  return {
    async measure(body: RichNode, hint?: MeasureLayoutHint) {
      signal.throwIfAborted();
      if (!lazyModulesReady) {
        await warmLazyPresentationChunks;
        signal.throwIfAborted();
      }
      if (document.fonts.status !== 'loaded') {
        await document.fonts.ready;
        signal.throwIfAborted();
      }

      host.dataset.density = hint?.density ?? 'normal';
      host.dataset.variant = hint?.bento ? 'bento' : hint?.split ? 'split' : 'standard';

      flushSync(() =>
        root.render(
          <PresentationBodyView
            body={body}
            bento={hint?.bento}
            split={hint?.split}
          />
        )
      );
      fitPresentationWideElements(host, { fitVertical: false });

      // Fast synchronous path: when all blocks (text, lists, Bento cards, formulas,
      // code blocks, standard tables) are already rendered in DOM without pending
      // async diagrams/media/flat-table-ResizeObserver, read height immediately in 0 frames!
      const needsAsyncSettle =
        hasAsyncPendingContent(host) ||
        Boolean(host.querySelector('.table-shell[data-flat="true"],.html-widget-block'));

      if (!needsAsyncSettle) {
        const instantHeight = Math.ceil(host.getBoundingClientRect().height);
        // Yield once every ~14ms during massive decks so the UI stays 60fps responsive
        if (performance.now() - lastYieldAt >= 14) {
          await frame();
          lastYieldAt = performance.now();
          signal.throwIfAborted();
        }
        return instantHeight;
      }

      // Async stabilization path for Mermaid diagrams, images, flat tables & widgets
      const deadline = performance.now() + (firstAsyncWait ? 6000 : 900);
      firstAsyncWait = false;
      let previous = -1;
      let stable = 0;
      do {
        signal.throwIfAborted();
        await frame();
        fitPresentationWideElements(host, { fitVertical: false });
        const height = host.getBoundingClientRect().height;
        const loading = hasAsyncPendingContent(host);
        stable = height === previous && !loading ? stable + 1 : 0;
        previous = height;
        if (stable >= 2) break;
      } while (performance.now() < deadline);

      lastYieldAt = performance.now();
      signal.throwIfAborted();
      return Math.ceil(host.getBoundingClientRect().height);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      root.unmount();
      host.remove();
    },
  };
}
