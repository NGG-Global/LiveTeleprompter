/**
 * Countdown Timer for Game Mode with explicit Start, Pause, Reset,
 * and optional synthesized completion chime via Web Audio API.
 */

export function formatSeconds(totalSeconds) {
  const s = Math.max(0, Math.ceil(totalSeconds));
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(mins).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
}

export function playTimerChime() {
  try {
    const AudioCtx = typeof window !== "undefined" && (window.AudioContext || window.webkitAudioContext);
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const freqs = [587.33, 880]; // D5 -> A5 gentle pleasant chime
    freqs.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, now + idx * 0.16);
      gain.gain.setValueAtTime(0.001, now + idx * 0.16);
      gain.gain.exponentialRampToValueAtTime(0.14, now + idx * 0.16 + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.16 + 0.35);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.16);
      osc.stop(now + idx * 0.16 + 0.38);
    });
    setTimeout(() => {
      try { ctx.close(); } catch { /* ignore */ }
    }, 900);
  } catch {
    // Ignore audio restrictions
  }
}

export class GameTimer {
  constructor(durationSeconds = 30, options = {}) {
    this.durationSeconds = Math.max(1, Math.round(durationSeconds));
    this.remainingSeconds = this.durationSeconds;
    this.running = false;
    this.finished = false;
    this.soundEnabled = options.soundEnabled ?? true;
    this.onTick = options.onTick || null;
    this.onFinish = options.onFinish || null;
    this._interval = null;
  }

  configure(durationSeconds, { soundEnabled } = {}) {
    this.pause();
    this.durationSeconds = Math.max(1, Math.round(durationSeconds));
    this.remainingSeconds = this.durationSeconds;
    this.finished = false;
    if (typeof soundEnabled === "boolean") {
      this.soundEnabled = soundEnabled;
    }
    this._notify();
  }

  start() {
    if (this.running) return;
    if (this.remainingSeconds <= 0) {
      this.remainingSeconds = this.durationSeconds;
      this.finished = false;
    }
    this.running = true;
    this._notify();
    this._interval = setInterval(() => this.step(1), 1000);
  }

  step(seconds = 1) {
    if (!this.running) return;
    this.remainingSeconds = Math.max(0, this.remainingSeconds - seconds);
    if (this.remainingSeconds <= 0) {
      this.running = false;
      this.finished = true;
      this._clearInterval();
      if (this.soundEnabled) playTimerChime();
      this._notify();
      if (this.onFinish) {
        try { this.onFinish(); } catch { /* ignore */ }
      }
      return;
    }
    this._notify();
  }

  pause() {
    this.running = false;
    this._clearInterval();
    this._notify();
  }

  reset() {
    this.running = false;
    this.finished = false;
    this._clearInterval();
    this.remainingSeconds = this.durationSeconds;
    this._notify();
  }

  getState() {
    return {
      durationSeconds: this.durationSeconds,
      remainingSeconds: this.remainingSeconds,
      formatted: formatSeconds(this.remainingSeconds),
      running: this.running,
      finished: this.finished,
      urgent: this.remainingSeconds > 0 && this.remainingSeconds <= 5
    };
  }

  _notify() {
    if (this.onTick) {
      try { this.onTick(this.getState()); } catch { /* ignore */ }
    }
  }

  _clearInterval() {
    if (this._interval) {
      clearInterval(this._interval);
      this._interval = null;
    }
  }

  destroy() {
    this._clearInterval();
  }
}
