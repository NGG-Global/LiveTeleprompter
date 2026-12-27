/**
 * Native Web Speech API implementation of SpeechEngine.
 * Handles event.resultIndex properly, separates committed vs provisional state,
 * and rejects stale callbacks from superseded recognition sessions.
 */

import { SpeechEngine, ENGINE_STATES } from "./speech-engine.js";

export function getWebSpeechConstructor() {
  if (typeof window === "undefined") return null;
  return window.SpeechRecognition || window.webkitSpeechRecognition || null;
}

export class WebSpeechEngine extends SpeechEngine {
  constructor(options = {}) {
    super(options);
    this._ctor = options.SpeechRecognitionCtor || getWebSpeechConstructor();
    this._recognition = null;
    this._sessionId = 0;
    this._lastFinalKey = "";
    this._lastInterimKey = "";
    if (!this._ctor) {
      this.state = ENGINE_STATES.UNSUPPORTED;
    }
  }

  get name() {
    return "web-speech";
  }

  isSupported() {
    return Boolean(this._ctor);
  }

  start() {
    if (!this._ctor) {
      this._setState(ENGINE_STATES.UNSUPPORTED);
      this.emit("error", {
        code: "unsupported",
        fatal: true,
        message: "הדפדפן הנוכחי אינו תומך בזיהוי דיבור מובנה. ניתן להשתמש במצב ידני."
      });
      return false;
    }

    // Abort any stale session before starting a fresh one
    this._teardownCurrent(true);

    const sessionId = ++this._sessionId;
    this._lastFinalKey = "";
    this._lastInterimKey = "";

    let rec;
    try {
      rec = new this._ctor();
    } catch (err) {
      this._setState(ENGINE_STATES.ERROR);
      this.emit("error", {
        code: "init-failed",
        fatal: true,
        message: "לא ניתן לאתחל את מנוע זיהוי הדיבור בדפדפן זה.",
        rawError: err
      });
      return false;
    }

    rec.lang = this.lang;
    rec.continuous = this.continuous;
    rec.interimResults = this.interimResults;
    rec.maxAlternatives = this.maxAlternatives;

    this._recognition = rec;
    this._setState(ENGINE_STATES.STARTING);

    rec.onstart = () => {
      if (sessionId !== this._sessionId) return;
      this._setState(ENGINE_STATES.LISTENING);
      this.emit("start", { sessionId });
    };

    rec.onresult = (event) => {
      if (sessionId !== this._sessionId) return;
      if (!event || !event.results) return;

      const startIdx = typeof event.resultIndex === "number" ? event.resultIndex : 0;
      let provisionalParts = [];
      let provisionalAlternatives = [];
      let provisionalConfidence = 0;

      for (let i = startIdx; i < event.results.length; i++) {
        const res = event.results[i];
        if (!res || !res[0]) continue;
        const primaryText = String(res[0].transcript || "").trim();
        if (!primaryText) continue;

        const alternatives = [];
        for (let a = 0; a < res.length; a++) {
          const altText = String(res[a]?.transcript || "").trim();
          if (altText && !alternatives.includes(altText)) {
            alternatives.push(altText);
          }
        }
        const confidence = typeof res[0].confidence === "number" ? res[0].confidence : 0.85;

        if (res.isFinal) {
          const finalKey = `${i}:${primaryText}`;
          if (finalKey !== this._lastFinalKey) {
            this._lastFinalKey = finalKey;
            this._lastInterimKey = "";
            this.emit("result", {
              sessionId,
              resultIndex: i,
              transcript: primaryText,
              alternatives,
              confidence,
              isFinal: true,
              timestamp: Date.now()
            });
          }
        } else {
          provisionalParts.push(primaryText);
          if (provisionalAlternatives.length === 0) {
            provisionalAlternatives = alternatives;
          }
          provisionalConfidence = Math.max(provisionalConfidence, confidence);
        }
      }

      if (provisionalParts.length > 0) {
        const combinedInterim = provisionalParts.join(" ").trim();
        if (combinedInterim && combinedInterim !== this._lastInterimKey) {
          this._lastInterimKey = combinedInterim;
          this.emit("result", {
            sessionId,
            resultIndex: startIdx,
            transcript: combinedInterim,
            alternatives: provisionalAlternatives.length > 0 ? provisionalAlternatives : [combinedInterim],
            confidence: provisionalConfidence || 0.7,
            isFinal: false,
            timestamp: Date.now()
          });
        }
      }
    };

    rec.onerror = (event) => {
      if (sessionId !== this._sessionId) return;
      const code = event?.error || "unknown";
      const fatal = code === "not-allowed" || code === "service-not-allowed" || code === "audio-capture";
      if (fatal) {
        this._setState(ENGINE_STATES.ERROR);
      }
      this.emit("error", {
        sessionId,
        code,
        fatal,
        rawEvent: event
      });
    };

    rec.onend = () => {
      if (sessionId !== this._sessionId) return;
      this._recognition = null;
      if (this.state !== ENGINE_STATES.ERROR) {
        this._setState(ENGINE_STATES.IDLE);
      }
      this.emit("end", { sessionId });
    };

    try {
      rec.start();
      return true;
    } catch (err) {
      if (sessionId !== this._sessionId) return false;
      this._recognition = null;
      this._setState(ENGINE_STATES.ERROR);
      this.emit("error", {
        sessionId,
        code: "start-failed",
        fatal: false,
        rawError: err
      });
      return false;
    }
  }

  stop() {
    this._teardownCurrent(false);
    if (this.state !== ENGINE_STATES.UNSUPPORTED) {
      this._setState(ENGINE_STATES.IDLE);
    }
  }

  abort() {
    this._teardownCurrent(true);
    if (this.state !== ENGINE_STATES.UNSUPPORTED) {
      this._setState(ENGINE_STATES.IDLE);
    }
  }

  _teardownCurrent(useAbort) {
    // Increment sessionId immediately so any queued async events from old session are ignored
    this._sessionId += 1;
    const rec = this._recognition;
    this._recognition = null;
    if (!rec) return;
    try {
      rec.onstart = null;
      rec.onresult = null;
      rec.onerror = null;
      rec.onend = null;
      if (useAbort && typeof rec.abort === "function") {
        rec.abort();
      } else if (typeof rec.stop === "function") {
        rec.stop();
      }
    } catch {
      // Ignore already-stopped recognition exceptions
    }
  }
}
