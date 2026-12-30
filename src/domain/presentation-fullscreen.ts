export interface PresentationFullscreenDeps {
  isDesktop: boolean;
  getFullscreen: () => Promise<boolean>;
  setFullscreen: (fullscreen: boolean) => Promise<boolean>;
  onStateChange: (fullscreen: boolean) => void;
  onOutlineChange?: (open: boolean) => void;
  now?: () => number;
  transitionHoldMs?: number;
}

export interface PresentationFullscreenController {
  syncInitial: () => Promise<boolean>;
  toggle: (currentOutline: boolean) => Promise<boolean>;
  syncFromExternal: () => Promise<void>;
  handleEscape: (currentOutline: boolean) => Promise<boolean>;
  isOwnedFullscreen: () => boolean;
  dispose: () => void;
}

/**
 * Coordinates presentation fullscreen across Tauri macOS/Windows native window
 * fullscreen (`NSWindow.toggleFullScreen:` — avoiding WebKit's gray
 * `"Click to Exit Full Screen"` element-fullscreen placeholder in `WKWebView`)
 * and standard HTML5 Fullscreen API fallback in browser preview / Playwright tests.
 */
export function createPresentationFullscreenController(
  deps: PresentationFullscreenDeps
): PresentationFullscreenController {
  const clock = deps.now ?? (() => performance.now());
  const holdMs = deps.transitionHoldMs ?? 900;

  let current = false;
  let initialFullscreen = false;
  let ownsFullscreen = false;
  let savedOutlineBeforeFullscreen: boolean | null = null;
  let transitionUntil = 0;
  let reconcileTimer: ReturnType<typeof setTimeout> | null = null;
  let disposed = false;

  const clearReconcileTimer = () => {
    if (reconcileTimer !== null) {
      clearTimeout(reconcileTimer);
      reconcileTimer = null;
    }
  };

  const syncInitial = async (): Promise<boolean> => {
    if (disposed) return current;
    const isFull = await deps.getFullscreen();
    if (disposed || (deps.isDesktop && clock() < transitionUntil)) return current;
    initialFullscreen = isFull;
    current = isFull;
    deps.onStateChange(isFull);
    return isFull;
  };

  const syncFromExternal = async (): Promise<void> => {
    if (disposed || (deps.isDesktop && clock() < transitionUntil)) return;
    const isFull = await deps.getFullscreen();
    if (disposed || (deps.isDesktop && clock() < transitionUntil)) return;
    if (isFull !== current) {
      current = isFull;
      if (!isFull) {
        const wasOwned = ownsFullscreen;
        ownsFullscreen = false;
        initialFullscreen = false;
        if (wasOwned && savedOutlineBeforeFullscreen !== null) {
          const restored = savedOutlineBeforeFullscreen;
          savedOutlineBeforeFullscreen = null;
          deps.onOutlineChange?.(restored);
        }
      }
      deps.onStateChange(isFull);
    }
  };

  const toggle = async (currentOutline: boolean): Promise<boolean> => {
    if (disposed) return current;
    const nextTarget = !current;
    clearReconcileTimer();
    if (deps.isDesktop) {
      transitionUntil = clock() + holdMs;
    }
    try {
      const applied = await deps.setFullscreen(nextTarget);
      if (disposed) return applied;
      current = applied;
      if (applied) {
        ownsFullscreen = !initialFullscreen;
        savedOutlineBeforeFullscreen = currentOutline;
        if (currentOutline) {
          deps.onOutlineChange?.(false);
        }
      } else {
        ownsFullscreen = false;
        initialFullscreen = false;
        if (savedOutlineBeforeFullscreen !== null) {
          const restored = savedOutlineBeforeFullscreen;
          savedOutlineBeforeFullscreen = null;
          deps.onOutlineChange?.(restored);
        }
      }
      deps.onStateChange(applied);
      if (deps.isDesktop && holdMs > 0) {
        reconcileTimer = setTimeout(() => {
          reconcileTimer = null;
          transitionUntil = 0;
          void syncFromExternal().catch(() => {});
        }, holdMs + 40);
      }
      return applied;
    } catch (err) {
      transitionUntil = 0;
      throw err;
    }
  };

  const handleEscape = async (currentOutline: boolean): Promise<boolean> => {
    if (deps.isDesktop && current && ownsFullscreen) {
      try {
        await toggle(currentOutline);
        return true;
      } catch {
        return false;
      }
    }
    return false;
  };

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    clearReconcileTimer();
    if (ownsFullscreen) {
      ownsFullscreen = false;
      void deps.setFullscreen(false).catch(() => {});
    }
  };

  return {
    syncInitial,
    toggle,
    syncFromExternal,
    handleEscape,
    isOwnedFullscreen: () => ownsFullscreen,
    dispose,
  };
}
