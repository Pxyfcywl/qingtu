export const MIN_MATH_FIT_SCALE = 0.25;
export const MIN_TABLE_FIT_SCALE = 0.45;
export const MIN_VERTICAL_FIT_SCALE = 0.6;

export function computeProportionalFitScale(
  availableSize: number,
  naturalSize: number,
  minScale = MIN_MATH_FIT_SCALE,
  safetyMargin = 4
): number {
  if (availableSize <= 0 || naturalSize <= 0 || naturalSize <= availableSize + 1) {
    return 1;
  }
  const usable = Math.max(1, availableSize - safetyMargin);
  return Math.max(minScale, Math.min(1, usable / naturalSize));
}

export function fitPresentationWideElements(
  container: HTMLElement,
  options: { fitVertical?: boolean } = {}
): void {
  const bodyRoot = container.firstElementChild as HTMLElement | null;
  if (bodyRoot) {
    bodyRoot.style.transform = '';
    bodyRoot.style.transformOrigin = '';
  }
  container.style.overflowY = '';
  container.style.overflowX = '';

  // 1. Proportionally shrink wide display math blocks (`$$ ... $$`) so equations
  //    fit on one screen width without horizontal scrolling or right-edge clipping.
  const mathBlocks = container.querySelectorAll<HTMLElement>('.math-block');
  for (let i = 0; i < mathBlocks.length; i++) {
    const block = mathBlocks[i];
    const inner = block.firstElementChild as HTMLElement | null;
    const katexEl = block.querySelector<HTMLElement>('.katex');
    if (!inner || !katexEl) continue;

    inner.style.width = '';
    inner.style.transform = '';
    inner.style.marginLeft = '';
    block.style.height = '';

    const availW = block.clientWidth;
    const naturalW = Math.ceil(Math.max(katexEl.scrollWidth, katexEl.offsetWidth));
    const scale = computeProportionalFitScale(availW, naturalW, MIN_MATH_FIT_SCALE, 6);

    if (scale < 0.999) {
      const naturalH = Math.ceil(inner.offsetHeight || katexEl.offsetHeight);
      inner.style.width = `${naturalW}px`;
      inner.style.transformOrigin = 'top left';
      inner.style.transform = `scale(${scale.toFixed(4)})`;
      const scaledW = naturalW * scale;
      if (availW - scaledW > 2) {
        inner.style.marginLeft = `${Math.floor((availW - scaledW) / 2)}px`;
      }
      if (naturalH > 0) {
        block.style.height = `${Math.ceil(naturalH * scale) + 2}px`;
      }
      block.dataset.mathScaled = 'true';
    } else {
      delete block.dataset.mathScaled;
    }
  }

  // 2. Proportionally shrink wide inline formulas (`$ ... $`) that exceed their host paragraph/list item
  const inlineMaths = container.querySelectorAll<HTMLElement>('.math-inline');
  for (let i = 0; i < inlineMaths.length; i++) {
    const wrap = inlineMaths[i];
    const inner = wrap.firstElementChild as HTMLElement | null;
    const katexEl = wrap.querySelector<HTMLElement>('.katex');
    if (!inner || !katexEl) continue;

    wrap.style.width = '';
    wrap.style.height = '';
    wrap.style.overflow = '';
    inner.style.transform = '';

    const hostBlock = wrap.closest<HTMLElement>(
      'p,li,blockquote,.callout-content,.bento-card-body,.presentation-slide-body'
    );
    const availW = hostBlock?.clientWidth ?? container.clientWidth;
    const naturalW = Math.ceil(Math.max(katexEl.scrollWidth, katexEl.offsetWidth));
    const scale = computeProportionalFitScale(availW, naturalW, MIN_MATH_FIT_SCALE, 6);

    if (scale < 0.999) {
      const naturalH = Math.ceil(katexEl.offsetHeight);
      wrap.style.width = `${Math.ceil(naturalW * scale)}px`;
      if (naturalH > 0) {
        wrap.style.height = `${Math.ceil(naturalH * scale) + 2}px`;
      }
      wrap.style.overflow = 'hidden';
      inner.style.transformOrigin = 'top left';
      inner.style.transform = `scale(${scale.toFixed(4)})`;
    }
  }

  // 3. Proportionally shrink non-flat wide tables so they never require horizontal scrollbars
  const normalTables = container.querySelectorAll<HTMLElement>(
    '.table-shell:not([data-flat="true"])'
  );
  for (let i = 0; i < normalTables.length; i++) {
    const shell = normalTables[i];
    const wrapper = shell.querySelector<HTMLElement>('.tableWrapper');
    const stage = shell.querySelector<HTMLElement>('.table-scale-stage');
    const table = shell.querySelector<HTMLTableElement>('table');
    if (!wrapper || !stage || !table) continue;

    stage.style.width = '';
    stage.style.height = '';
    table.style.transform = '';

    const availW = wrapper.clientWidth;
    const naturalW = table.offsetWidth;
    const naturalH = table.offsetHeight;
    const scale = computeProportionalFitScale(availW, naturalW, MIN_TABLE_FIT_SCALE, 2);

    if (scale < 0.999 && naturalH > 0) {
      table.style.transformOrigin = 'top left';
      table.style.transform = `scale(${scale.toFixed(4)})`;
      stage.style.width = `${Math.min(availW, Math.ceil(naturalW * scale))}px`;
      stage.style.height = `${Math.ceil(naturalH * scale)}px`;
    }
  }

  // 4. Optional vertical proportional shrink for single-page tall indivisible content
  if (options.fitVertical && bodyRoot && !container.classList.contains('is-hero-body')) {
    const availH = container.clientHeight;
    const naturalH = bodyRoot.offsetHeight;
    if (availH > 0 && naturalH > availH + 2) {
      const vScale = computeProportionalFitScale(
        availH,
        naturalH,
        MIN_VERTICAL_FIT_SCALE,
        2
      );
      if (vScale < 0.999) {
        bodyRoot.style.transformOrigin = 'top center';
        bodyRoot.style.transform = `scale(${vScale.toFixed(4)})`;
        if (naturalH * vScale <= availH + 3) {
          container.style.overflowY = 'hidden';
          container.style.overflowX = 'hidden';
        }
      }
    }
  }
}
