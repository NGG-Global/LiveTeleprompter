/**
 * RecognitionController: manages speech engine lifecycle, bounded restarts with backoff,
 * deduplication, tab visibility changes, permission denial, and feeds ReadingTracker.
 */

import { TRACKER_STATES } from "./reading-tracker.js";

export const RECOGNITION_STATUS = Object.freeze({
  OFF: "off",
  STARTING: "starting",
  LISTENING: "listening",
  RECONNECTING: "reconnecting",
  PAUSED: "paused",
  ERROR: "error",
  UNSUPPORTED: "unsupported"
});

const HEBREW_ERRORS = {
  "not-allowed": "הגישה למיקרופון נדחתה. אשרו הרשאת מיקרופון בהגדרות הדפדפן או המשיכו במצב ידני.",
  "service-not-allowed": "שירות זיהוי הדיבור חסום בדפדפן זה. ניתן להמשיך במצב ידני.",
  "audio-capture": "לא נמצא מיקרופון זמין במכשיר. בדקו את חיבור המיקרופון או המשיכו במצב ידני.",
  "network": "אירעה שגיאת רשת בשירות זיהוי הדיבור. מנסה להתחבר מחדש...",
  "no-speech": "לא נקלט דיבור — ממשיך להאזין.",
  "aborted": "זיהוי הדיבור הופסק זמנית.",
  "unsupported": "הדפדפן אינו תומך בזיהוי דיבור (Web Speech API). ניתן להשתמש במצב ידני או בדפדפן Chrome.",
  "max-retries": "החיבור לזיהוי הדיבור נותק מספר פעמים. לחצו על כפתור המיקרופון לניסיון נוסף או המשיכו במצב ידני."
};

export function getHebrewSpeechError(code) {
  return HEBREW_ERRORS[code] || "אירעה שגיאה בזיהוי הדיבור. ניתן להמשיך במצב ידני.";
}

export class RecognitionController {
  constructor({ engine, tracker, autoRestart = true, maxRetries = 5, baseBackoffMs = 450, onStatusChange = null, onError = null } = {}) {
    this.engine = engine;
    this.tracker = tracker;
    this.autoRestart = autoRestart;
    this.maxRetries = maxRetries;
    this.baseBackoffMs = baseBackoffMs;
    this.onStatusChange = onStatusChange;
    this.onError = onError;

    this.status = engine?.isSupported() ? RECOGNITION_STATUS.OFF : RECOGNITION_STATUS.UNSUPPORTED;
    this.desiredListening = false;
    this.permissionDenied = false;
    this.restartCount = 0;
    this.consecutiveRetries = 0;

    this._restartTimer = null;
    this._tickTimer = null;
    this._engineUnsubs = [];
    this._lastFinalText = "";
    this._lastFinalAt = 0;
    this._pausedByVisibility = false;
    this._activeSessionGeneration = 0;

    this._onVisibilityChange = this._handleVisibilityChange.bind(this);
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", this._onVisibilityChange);
    }

    if (this.engine) {
      this._bindEngine(this.engine);
    }
  }

  setEngine(newEngine) {
    this.stop();
    this._unbindEngine();
    this.engine = newEngine;
    this.permissionDenied = false;
    this.consecutiveRetries = 0;
    this.status = newEngine?.isSupported() ? RECOGNITION_STATUS.OFF : RECOGNITION_STATUS.UNSUPPORTED;
    if (newEngine) {
      this._bindEngine(newEngine);
    }
    this._notifyStatus();
  }

  setAutoRestart(enabled) {
    this.autoRestart = Boolean(enabled);
  }

  _bindEngine(engine) {
    this._engineUnsubs.push(
      engine.on("start", () => {
        this._clearRestartTimer();
        this.consecutiveRetries = 0;
        this._setStatus(RECOGNITION_STATUS.LISTENING);
        if (this.tracker && this.tracker.state !== TRACKER_STATES.READING) {
          this.tracker.setState(TRACKER_STATES.LISTENING);
        }
      }),
      engine.on("result", (ev) => this._handleResult(ev)),
      engine.on("error", (ev) => this._handleError(ev)),
      engine.on("end", (ev) => this._handleEnd(ev))
    );
  }

  _unbindEngine() {
    for (const unsub of this._engineUnsubs) {
      try { unsub(); } catch { /* ignore */ }
    }
    this._engineUnsubs = [];
  }

  _setStatus(next) {
    if (this.status === next) return;
    this.status = next;
    this._notifyStatus();
  }

  _notifyStatus() {
    if (this.onStatusChange) {
      try {
        this.onStatusChange({
          status: this.status,
          restartCount: this.restartCount,
          desiredListening: this.desiredListening
        });
      } catch { /* ignore */ }
    }
  }

  start() {
    if (!this.engine || !this.engine.isSupported()) {
      this._setStatus(RECOGNITION_STATUS.UNSUPPORTED);
      if (this.tracker) this.tracker.setState(TRACKER_STATES.MANUAL);
      if (this.onError) this.onError({ code: "unsupported", message: getHebrewSpeechError("unsupported"), fatal: true });
      return false;
    }

    this._clearRestartTimer();
    this.desiredListening = true;
    this.permissionDenied = false;
    this.consecutiveRetries = 0;
    this._pausedByVisibility = false;
    this._activeSessionGeneration += 1;

    this._setStatus(RECOGNITION_STATUS.STARTING);
    if (this.tracker) {
      this.tracker.setState(TRACKER_STATES.LISTENING);
    }
    this._startTickLoop();
    return this.engine.start();
  }

  pause() {
    this._clearRestartTimer();
    this.desiredListening = false;
    this._activeSessionGeneration += 1;
    this._stopTickLoop();
    if (this.engine) {
      this.engine.stop();
    }
    this._setStatus(RECOGNITION_STATUS.PAUSED);
    if (this.tracker) {
      this.tracker.setState(TRACKER_STATES.PAUSED);
    }
  }

  stop() {
    this._clearRestartTimer();
    this.desiredListening = false;
    this._pausedByVisibility = false;
    this._activeSessionGeneration += 1;
    this._stopTickLoop();
    if (this.engine) {
      this.engine.stop();
    }
    this._setStatus(
      this.engine?.isSupported() ? RECOGNITION_STATUS.OFF : RECOGNITION_STATUS.UNSUPPORTED
    );
  }

  /**
   * Resets deduplication and tracker speech context when changing scripts or resuming after a question.
   */
  resetTranscriptContext() {
    this._lastFinalText = "";
    this._lastFinalAt = 0;
    if (this.tracker) {
      this.tracker.clearSpeechContext();
    }
  }

  _handleResult(ev) {
    if (!this.desiredListening) return;
    if (!ev || typeof ev.transcript !== "string") return;

    const text = ev.transcript.trim();
    if (!text) return;

    const now = ev.timestamp ?? Date.now();

    // Suppress duplicate back-to-back identical final transcripts (common in Chrome Android)
    if (ev.isFinal) {
      if (text === this._lastFinalText && now - this._lastFinalAt < 1800) {
        return;
      }
      this._lastFinalText = text;
      this._lastFinalAt = now;
    }

    if (this.tracker) {
      this.tracker.processSpeech({
        transcript: text,
        alternatives: ev.alternatives,
        confidence: ev.confidence,
        isFinal: Boolean(ev.isFinal),
        timestamp: now
      });
    }
  }

  _handleError(ev) {
    const code = ev?.code || "unknown";
    // "no-speech" is a normal idle event in Web Speech API, not a fatal error
    if (code === "no-speech") {
      if (this.tracker) this.tracker.tick();
      return;
    }

    if (code === "not-allowed" || code === "service-not-allowed") {
      this.permissionDenied = true;
      this.desiredListening = false;
      this._clearRestartTimer();
      this._stopTickLoop();
      this._setStatus(RECOGNITION_STATUS.ERROR);
      if (this.tracker) this.tracker.setState(TRACKER_STATES.MANUAL);
      if (this.onError) {
        this.onError({ code, message: getHebrewSpeechError(code), fatal: true });
      }
      return;
    }

    if (code === "audio-capture") {
      this.desiredListening = false;
      this._clearRestartTimer();
      this._stopTickLoop();
      this._setStatus(RECOGNITION_STATUS.ERROR);
      if (this.tracker) this.tracker.setState(TRACKER_STATES.MANUAL);
      if (this.onError) {
        this.onError({ code, message: getHebrewSpeechError(code), fatal: true });
      }
      return;
    }

    if (this.onError && code !== "aborted") {
      this.onError({ code, message: getHebrewSpeechError(code), fatal: false });
    }
  }

  _handleEnd() {
    if (!this.desiredListening || this.permissionDenied || !this.autoRestart) {
      if (this.status !== RECOGNITION_STATUS.ERROR && this.status !== RECOGNITION_STATUS.PAUSED) {
        this._setStatus(RECOGNITION_STATUS.OFF);
      }
      return;
    }

    if (this.consecutiveRetries >= this.maxRetries) {
      this.desiredListening = false;
      this._stopTickLoop();
      this._setStatus(RECOGNITION_STATUS.ERROR);
      if (this.tracker) this.tracker.setState(TRACKER_STATES.MANUAL);
      if (this.onError) {
        this.onError({
          code: "max-retries",
          message: getHebrewSpeechError("max-retries"),
          fatal: true
        });
      }
      return;
    }

    // Controlled bounded retry with exponential backoff
    const gen = this._activeSessionGeneration;
    const delay = Math.min(4000, this.baseBackoffMs * Math.pow(1.6, this.consecutiveRetries));
    this.consecutiveRetries += 1;
    this.restartCount += 1;
    this._setStatus(RECOGNITION_STATUS.RECONNECTING);
    if (this.tracker) {
      this.tracker.onRecognitionRestarted();
    }

    this._clearRestartTimer();
    this._restartTimer = setTimeout(() => {
      if (!this.desiredListening || this.permissionDenied || gen !== this._activeSessionGeneration) {
        return;
      }
      this.engine.start();
    }, delay);
  }

  _handleVisibilityChange() {
    if (typeof document === "undefined") return;
    if (document.hidden) {
      if (this.desiredListening) {
        this._pausedByVisibility = true;
        this._clearRestartTimer();
        if (this.engine) this.engine.stop();
      }
    } else if (this._pausedByVisibility) {
      this._pausedByVisibility = false;
      if (this.desiredListening && !this.permissionDenied && this.engine) {
        this.engine.start();
      }
    }
  }

  _startTickLoop() {
    this._stopTickLoop();
    this._tickTimer = setInterval(() => {
      if (this.tracker && this.desiredListening) {
        this.tracker.tick(Date.now());
      }
    }, 1000);
  }

  _stopTickLoop() {
    if (this._tickTimer) {
      clearInterval(this._tickTimer);
      this._tickTimer = null;
    }
  }

  _clearRestartTimer() {
    if (this._restartTimer) {
      clearTimeout(this._restartTimer);
      this._restartTimer = null;
    }
  }

  destroy() {
    this.stop();
    this._unbindEngine();
    if (typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", this._onVisibilityChange);
    }
  }
}
