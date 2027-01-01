// Unified disabling of browser / macOS WKWebView native English spellcheck,
// autocorrect ("dspark" -> "Spark"), and auto-capitalization across all Qingtu
// prose editors, code blocks, titles, and inputs.
// Note: Qingtu's intentional LaTeX Chinese-IME syntax correction (`、frac` -> `\frac`)
// lives exclusively inside `MathPopover.tsx` (`autoCorrectLatexInput`) and is unaffected.

export const NO_AUTOCORRECT_ATTRS = {
  spellCheck: false,
  autoCorrect: 'off',
  autoCapitalize: 'off',
} as const;

export function applyNoAutocorrectDomAttrs(el: HTMLElement): void {
  el.spellcheck = false;
  el.setAttribute('spellcheck', 'false');
  el.setAttribute('autocorrect', 'off');
  el.setAttribute('autocapitalize', 'off');
}

function isTextEditableTarget(target: EventTarget | null): target is HTMLElement {
  if (!(target instanceof HTMLElement)) return false;
  if (target instanceof HTMLTextAreaElement) return true;
  if (target instanceof HTMLInputElement) {
    const t = (target.type || 'text').toLowerCase();
    return t === 'text' || t === 'search' || t === 'url' || t === 'email' || t === 'tel';
  }
  if (target.isContentEditable) {
    return target.closest<HTMLElement>('[contenteditable="true"]') !== null;
  }
  return false;
}

export function installGlobalNoAutocorrectGuard(targetWindow: Window = window): () => void {
  const onFocusIn = (event: FocusEvent) => {
    const raw = event.target;
    if (!isTextEditableTarget(raw)) return;
    const host =
      raw instanceof HTMLInputElement || raw instanceof HTMLTextAreaElement
        ? raw
        : raw.closest<HTMLElement>('[contenteditable="true"]') ?? raw;
    applyNoAutocorrectDomAttrs(host);
  };

  const onBeforeInput = (event: Event) => {
    const inputEvent = event as InputEvent;
    // Block native OS spellcheck / autocorrect replacement popups (e.g. macOS "dspark" -> "Spark")
    // while leaving IME composition (`isComposing`) untouched.
    if (inputEvent.inputType === 'insertReplacementText' && !inputEvent.isComposing) {
      event.preventDefault();
    }
  };

  targetWindow.addEventListener('focusin', onFocusIn, true);
  targetWindow.addEventListener('beforeinput', onBeforeInput, true);
  return () => {
    targetWindow.removeEventListener('focusin', onFocusIn, true);
    targetWindow.removeEventListener('beforeinput', onBeforeInput, true);
  };
}
