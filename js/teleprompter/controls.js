/**
 * Teleprompter floating controls, keyboard shortcuts (Hebrew-layout safe via e.code),
 * fullscreen management, auto-hide dimming, and Screen Wake Lock.
 */

import { isEditableElement } from "../utils/accessibility.js";

export class TeleprompterControls {
  constructor({ rootEl, controlsWrapEl, callbacks, autoHide = true, keepScreenAwake = true }) {
    this.rootEl = rootEl;
    this.controlsWrapEl = controlsWrapEl;
    this.callbacks = callbacks || {};
    this.autoHide = autoHide;
    this.keepScreenAwake = keepScreenAwake;

    this._active = false;
    this._dimTimer = null;
    this._wakeLock = null;

    this._onKeyDown = this._handleKeyDown.bind(this);
    this._onActivity = this._handleActivity.bind(this);
    this._onVisibility = this._handleVisibility.bind(this);
  }

  configure({ autoHide, keepScreenAwake }) {
    if (typeof autoHide === "boolean") {
      this.autoHide = autoHide;
      if (!autoHide) {
        this.controlsWrapEl?.classList.remove("is-dimmed");
        this._clearDimTimer();
      }
    }
    if (typeof keepScreenAwake === "boolean") {
      this.keepScreenAwake = keepScreenAwake;
      if (this._active) {
        if (keepScreenAwake) this.requestWakeLock();
        else this.releaseWakeLock();
      }
    }
  }

  activate() {
    if (this._active) return;
    this._active = true;
    document.addEventListener("keydown", this._onKeyDown);
    this.rootEl.addEventListener("mousemove", this._onActivity, { passive: true });
    this.rootEl.addEventListener("pointerdown", this._onActivity, { passive: true });
    this.rootEl.addEventListener("touchstart", this._onActivity, { passive: true });
    document.addEventListener("visibilitychange", this._onVisibility);
    if (this.keepScreenAwake) {
      this.requestWakeLock();
    }
    this._scheduleDim();
  }

  deactivate() {
    if (!this._active) return;
    this._active = false;
    this._clearDimTimer();
    this.controlsWrapEl?.classList.remove("is-dimmed");
    document.removeEventListener("keydown", this._onKeyDown);
    this.rootEl.removeEventListener("mousemove", this._onActivity);
    this.rootEl.removeEventListener("pointerdown", this._onActivity);
    this.rootEl.removeEventListener("touchstart", this._onActivity);
    document.removeEventListener("visibilitychange", this._onVisibility);
    this.releaseWakeLock();
  }

  _handleActivity() {
    this.controlsWrapEl?.classList.remove("is-dimmed");
    this._scheduleDim();
  }

  _scheduleDim() {
    this._clearDimTimer();
    if (!this._active || !this.autoHide) return;
    this._dimTimer = setTimeout(() => {
      if (this._active && this.autoHide) {
        this.controlsWrapEl?.classList.add("is-dimmed");
      }
    }, 3400);
  }

  _clearDimTimer() {
    if (this._dimTimer) {
      clearTimeout(this._dimTimer);
      this._dimTimer = null;
    }
  }

  _handleKeyDown(e) {
    if (!this._active) return;
    // Never intercept when typing in inputs/textareas/selects or while a modal is open
    if (isEditableElement(e.target)) return;
    if (document.querySelector(".modal-backdrop")) {
      if (e.key === "Escape") {
        this.callbacks.onEscape?.();
      }
      return;
    }

    this._handleActivity();

    if (e.code === "Space") {
      e.preventDefault();
      this.callbacks.onTogglePlay?.();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      this.callbacks.onNextSentence?.();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      this.callbacks.onPrevSentence?.();
    } else if (e.key === "ArrowRight") {
      // RTL reading order: Right arrow moves backward
      e.preventDefault();
      this.callbacks.onStepBackward?.();
    } else if (e.key === "ArrowLeft") {
      // RTL reading order: Left arrow moves forward
      e.preventDefault();
      this.callbacks.onStepForward?.();
    } else if (e.code === "KeyF" && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      this.toggleFullscreen();
    } else if (e.code === "KeyM" && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      this.callbacks.onToggleMic?.();
    } else if (e.key === "+" || e.key === "=" || e.code === "NumpadAdd") {
      e.preventDefault();
      this.callbacks.onFontIncrease?.();
    } else if (e.key === "-" || e.code === "NumpadSubtract") {
      e.preventDefault();
      this.callbacks.onFontDecrease?.();
    } else if (e.key === "Escape") {
      if (document.fullscreenElement) {
        this.exitFullscreen();
      } else {
        this.callbacks.onEscape?.();
      }
    }
  }

  async toggleFullscreen() {
    try {
      if (!document.fullscreenElement) {
        await (this.rootEl.requestFullscreen?.() || document.documentElement.requestFullscreen?.());
      } else {
        await document.exitFullscreen?.();
      }
    } catch {
      // Fullscreen may be unsupported or blocked by browser policy
    }
  }

  async exitFullscreen() {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen?.();
      }
    } catch {
      // ignore
    }
  }

  async requestWakeLock() {
    try {
      if ("wakeLock" in navigator && !this._wakeLock && document.visibilityState === "visible") {
        this._wakeLock = await navigator.wakeLock.request("screen");
        this._wakeLock.addEventListener("release", () => {
          this._wakeLock = null;
        });
      }
    } catch {
      // Wake Lock not available or denied
    }
  }

  async releaseWakeLock() {
    try {
      if (this._wakeLock) {
        await this._wakeLock.release();
        this._wakeLock = null;
      }
    } catch {
      this._wakeLock = null;
    }
  }

  _handleVisibility() {
    if (document.visibilityState === "visible" && this._active && this.keepScreenAwake) {
      this.requestWakeLock();
    }
  }
}
