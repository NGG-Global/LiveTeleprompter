/**
 * Smooth requestAnimationFrame Teleprompter Scroller.
 * Separates logical reading position (token index) from visual scroll position (scrollTop),
 * keeps active reading line near ~35% of viewport, recalculates layout on resize/font/fullscreen,
 * respects prefers-reduced-motion, and supports an explicit constant-speed manual auto-scroll fallback.
 */

import { prefersReducedMotion } from "../utils/accessibility.js";

export class TeleprompterScroller {
  constructor(viewportEl, renderer, options = {}) {
    this.viewportEl = viewportEl;
    this.renderer = renderer;

    this.readingAnchorRatio = (options.readingPosition ?? 35) / 100;
    this.smoothness = options.smoothScrollIntensity ?? 0.14;
    this.reducedMotionSetting = Boolean(options.reducedMotion);
    this.manualScrollSpeed = options.manualScrollSpeed ?? 48; // px/sec

    this.logicalTokenIndex = 0;
    this.targetScrollTop = 0;
    this.visualScrollTop = 0;

    this.manualAutoScrollActive = false;
    this._rafId = null;
    this._lastFrameTime = 0;
    this._userScrollingUntil = 0;
    this._cachedTokenTops = null;

    this._onWheelOrTouch = () => {
      // Allow manual user scroll without immediately fighting back
      this._userScrollingUntil = performance.now() + 1800;
      this.visualScrollTop = this.viewportEl.scrollTop;
      this.targetScrollTop = this.viewportEl.scrollTop;
    };

    this._onLayoutChange = () => {
      this.recalculateLayout(true);
    };

    this.viewportEl.addEventListener("wheel", this._onWheelOrTouch, { passive: true });
    this.viewportEl.addEventListener("touchmove", this._onWheelOrTouch, { passive: true });
    window.addEventListener("resize", this._onLayoutChange);
    window.addEventListener("orientationchange", this._onLayoutChange);
    document.addEventListener("fullscreenchange", this._onLayoutChange);

    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(() => this.recalculateLayout(true));
    }
  }

  configure(settings) {
    this.readingAnchorRatio = Math.max(0.15, Math.min(0.65, (settings.readingPosition ?? 35) / 100));
    this.smoothness = Math.max(0.05, Math.min(0.45, settings.smoothScrollIntensity ?? 0.14));
    this.reducedMotionSetting = Boolean(settings.reducedMotion);
    this.manualScrollSpeed = Math.max(12, Math.min(200, settings.manualScrollSpeed ?? 48));
    this.recalculateLayout(true);
  }

  /**
   * Invalidates cached layout positions and snaps smoothly while preserving logical reading position.
   */
  recalculateLayout(preservePosition = true) {
    this._cachedTokenTops = null;
    if (preservePosition && !this.manualAutoScrollActive) {
      this.scrollToToken(this.logicalTokenIndex, { immediate: true });
    }
  }

  _measureTokenTop(tokenIndex) {
    const el = this.renderer.getTokenElement(tokenIndex);
    if (!el) return 0;
    const vpRect = this.viewportEl.getBoundingClientRect();
    const elRect = el.getBoundingClientRect();
    return elRect.top - vpRect.top + this.viewportEl.scrollTop;
  }

  /**
   * Sets logical reading position and smoothly moves visual scrollTop toward it.
   */
  scrollToToken(tokenIndex, { immediate = false } = {}) {
    this.logicalTokenIndex = Math.max(0, tokenIndex);
    const tokenTop = this._measureTokenTop(this.logicalTokenIndex);
    const anchorOffset = this.viewportEl.clientHeight * this.readingAnchorRatio;
    const maxScroll = Math.max(0, this.viewportEl.scrollHeight - this.viewportEl.clientHeight);
    const desired = Math.max(0, Math.min(maxScroll, tokenTop - anchorOffset));

    this.targetScrollTop = desired;

    if (immediate || prefersReducedMotion(this.reducedMotionSetting)) {
      this.visualScrollTop = desired;
      this.viewportEl.scrollTop = desired;
      return;
    }

    this._ensureLoop();
  }

  /**
   * Scrolls cleanly to a specific element (e.g. a newly reached Game Question card).
   */
  scrollToElement(domElement, { immediate = false } = {}) {
    if (!domElement) return;
    const vpRect = this.viewportEl.getBoundingClientRect();
    const elRect = domElement.getBoundingClientRect();
    const elTop = elRect.top - vpRect.top + this.viewportEl.scrollTop;
    const desired = Math.max(0, elTop - this.viewportEl.clientHeight * 0.14);
    this.targetScrollTop = desired;
    if (immediate || prefersReducedMotion(this.reducedMotionSetting)) {
      this.visualScrollTop = desired;
      this.viewportEl.scrollTop = desired;
      return;
    }
    this._ensureLoop();
  }

  /**
   * Explicit constant-speed manual auto-scroll fallback (ONLY active when user enables manual auto-scroll).
   * Voice-follow mode NEVER uses this timer.
   */
  setManualAutoScroll(running) {
    this.manualAutoScrollActive = Boolean(running);
    if (this.manualAutoScrollActive) {
      this.visualScrollTop = this.viewportEl.scrollTop;
      this._lastFrameTime = performance.now();
      this._ensureLoop();
    }
  }

  stop() {
    this.manualAutoScrollActive = false;
    if (this._rafId !== null) {
      cancelAnimationFrame(this._rafId);
      this._rafId = null;
    }
  }

  _ensureLoop() {
    if (this._rafId !== null) return;
    this._lastFrameTime = performance.now();
    this._rafId = requestAnimationFrame((ts) => this._tick(ts));
  }

  _tick(now) {
    const dt = Math.min(0.1, Math.max(0.001, (now - this._lastFrameTime) / 1000));
    this._lastFrameTime = now;

    if (this.manualAutoScrollActive) {
      if (now >= this._userScrollingUntil) {
        const maxScroll = Math.max(0, this.viewportEl.scrollHeight - this.viewportEl.clientHeight);
        this.visualScrollTop = Math.min(maxScroll, this.visualScrollTop + this.manualScrollSpeed * dt);
        this.viewportEl.scrollTop = this.visualScrollTop;
        if (this.visualScrollTop >= maxScroll - 1) {
          this.manualAutoScrollActive = false;
        }
      }
      if (this.manualAutoScrollActive) {
        this._rafId = requestAnimationFrame((ts) => this._tick(ts));
      } else {
        this._rafId = null;
      }
      return;
    }

    // Voice/Logical follow interpolation
    if (now >= this._userScrollingUntil) {
      const current = this.viewportEl.scrollTop;
      const diff = this.targetScrollTop - current;
      if (Math.abs(diff) < 0.75) {
        this.viewportEl.scrollTop = this.targetScrollTop;
        this.visualScrollTop = this.targetScrollTop;
        this._rafId = null;
        return;
      }
      // Frame-rate independent exponential smoothing
      const factor = 1 - Math.pow(1 - this.smoothness, dt * 60);
      this.visualScrollTop = current + diff * factor;
      this.viewportEl.scrollTop = this.visualScrollTop;
      this._rafId = requestAnimationFrame((ts) => this._tick(ts));
    } else {
      this._rafId = null;
    }
  }

  destroy() {
    this.stop();
    this.viewportEl.removeEventListener("wheel", this._onWheelOrTouch);
    this.viewportEl.removeEventListener("touchmove", this._onWheelOrTouch);
    window.removeEventListener("resize", this._onLayoutChange);
    window.removeEventListener("orientationchange", this._onLayoutChange);
    document.removeEventListener("fullscreenchange", this._onLayoutChange);
  }
}
