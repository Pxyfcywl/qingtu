import { describe, expect, it, vi } from 'vitest';
import { createPresentationFullscreenController } from '../src/domain/presentation-fullscreen';

describe('presentation-fullscreen controller', () => {
  it('toggles native desktop window fullscreen, auto-collapses outline, and restores on exit', async () => {
    let osFullscreen = false;
    let uiFullscreen = false;
    let uiOutline = true;
    let nowMs = 1000;

    const setCalls: boolean[] = [];
    const controller = createPresentationFullscreenController({
      isDesktop: true,
      getFullscreen: async () => osFullscreen,
      setFullscreen: async target => {
        setCalls.push(target);
        osFullscreen = target;
        return target;
      },
      onStateChange: next => {
        uiFullscreen = next;
      },
      onOutlineChange: next => {
        uiOutline = next;
      },
      now: () => nowMs,
      transitionHoldMs: 0,
    });

    await controller.syncInitial();
    expect(uiFullscreen).toBe(false);
    expect(controller.isOwnedFullscreen()).toBe(false);

    // Enter fullscreen from PPT toolbar
    const entered = await controller.toggle(uiOutline);
    expect(entered).toBe(true);
    expect(uiFullscreen).toBe(true);
    expect(uiOutline).toBe(false);
    expect(controller.isOwnedFullscreen()).toBe(true);
    expect(setCalls).toEqual([true]);

    // Exit fullscreen from PPT toolbar restores previous outline state
    nowMs += 1000;
    const exited = await controller.toggle(uiOutline);
    expect(exited).toBe(false);
    expect(uiFullscreen).toBe(false);
    expect(uiOutline).toBe(true);
    expect(controller.isOwnedFullscreen()).toBe(false);
    expect(setCalls).toEqual([true, false]);

    controller.dispose();
  });

  it('ignores transient mid-animation resize reads on macOS and reconciles after transition window', async () => {
    vi.useFakeTimers();
    try {
      let osFullscreen = false;
      let uiFullscreen = false;
      let nowMs = 100;

      const controller = createPresentationFullscreenController({
        isDesktop: true,
        getFullscreen: async () => osFullscreen,
        setFullscreen: async target => {
          // Simulate macOS NSWindow.toggleFullScreen: where styleMask updates asynchronously ~450ms later
          setTimeout(() => {
            osFullscreen = target;
          }, 450);
          return target;
        },
        onStateChange: next => {
          uiFullscreen = next;
        },
        now: () => nowMs,
        transitionHoldMs: 800,
      });

      await controller.syncInitial();
      await controller.toggle(false);
      expect(uiFullscreen).toBe(true);

      // 150ms into macOS Space transition: osFullscreen is still false, resize fires
      nowMs = 250;
      await controller.syncFromExternal();
      // Must NOT flicker back to false!
      expect(uiFullscreen).toBe(true);

      // Advance past 450ms so macOS finishes transition, then past 840ms reconcile timer
      nowMs = 960;
      await vi.advanceTimersByTimeAsync(900);
      expect(osFullscreen).toBe(true);
      expect(uiFullscreen).toBe(true);

      controller.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it('steps down owned desktop fullscreen on Escape and cleans up on unmount without disturbing pre-existing fullscreen', async () => {
    let osFullscreen = false;
    let uiFullscreen = false;
    let uiOutline = true;

    const controller = createPresentationFullscreenController({
      isDesktop: true,
      getFullscreen: async () => osFullscreen,
      setFullscreen: async target => {
        osFullscreen = target;
        return target;
      },
      onStateChange: next => {
        uiFullscreen = next;
      },
      onOutlineChange: next => {
        uiOutline = next;
      },
      transitionHoldMs: 0,
    });

    await controller.syncInitial();
    await controller.toggle(uiOutline);
    expect(uiFullscreen).toBe(true);
    expect(uiOutline).toBe(false);

    // 1st Escape exits fullscreen and restores outline without closing presentation
    const firstEscHandled = await controller.handleEscape(uiOutline);
    expect(firstEscHandled).toBe(true);
    expect(osFullscreen).toBe(false);
    expect(uiFullscreen).toBe(false);
    expect(uiOutline).toBe(true);

    // 2nd Escape returns false so presentation dialog closes
    const secondEscHandled = await controller.handleEscape(uiOutline);
    expect(secondEscHandled).toBe(false);

    // Enter fullscreen again and unmount directly ("退出演示") -> dispose restores normal window
    await controller.toggle(uiOutline);
    expect(osFullscreen).toBe(true);
    controller.dispose();
    expect(osFullscreen).toBe(false);

    // If window was ALREADY in macOS system fullscreen before opening presentation,
    // closing presentation does not forcibly exit the user's system fullscreen Space
    osFullscreen = true;
    const preFullController = createPresentationFullscreenController({
      isDesktop: true,
      getFullscreen: async () => osFullscreen,
      setFullscreen: async target => {
        osFullscreen = target;
        return target;
      },
      onStateChange: next => {
        uiFullscreen = next;
      },
      transitionHoldMs: 0,
    });
    await preFullController.syncInitial();
    expect(uiFullscreen).toBe(true);
    expect(preFullController.isOwnedFullscreen()).toBe(false);
    expect(await preFullController.handleEscape(false)).toBe(false);
    preFullController.dispose();
    expect(osFullscreen).toBe(true);
  });

  it('syncs external exit (e.g. macOS green traffic light / browser fullscreenchange)', async () => {
    let domFullscreen = false;
    let uiFullscreen = false;
    let uiOutline = true;

    const controller = createPresentationFullscreenController({
      isDesktop: false,
      getFullscreen: async () => domFullscreen,
      setFullscreen: async target => {
        domFullscreen = target;
        return target;
      },
      onStateChange: next => {
        uiFullscreen = next;
      },
      onOutlineChange: next => {
        uiOutline = next;
      },
    });

    await controller.syncInitial();
    await controller.toggle(uiOutline);
    expect(uiFullscreen).toBe(true);
    expect(uiOutline).toBe(false);

    // Simulate browser exiting HTML5 fullscreen via Escape
    domFullscreen = false;
    await controller.syncFromExternal();
    expect(uiFullscreen).toBe(false);
    expect(uiOutline).toBe(true);
    expect(controller.isOwnedFullscreen()).toBe(false);

    controller.dispose();
  });
});
