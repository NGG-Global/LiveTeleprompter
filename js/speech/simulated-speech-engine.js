/**
 * Deterministic SimulatedSpeechEngine implementing the exact same SpeechEngine interface.
 * Used by both the automated test suite and the ?debug=1 developer panel.
 */

import { SpeechEngine, ENGINE_STATES } from "./speech-engine.js";

export class SimulatedSpeechEngine extends SpeechEngine {
  constructor(options = {}) {
    super(options);
    this._sessionId = 0;
    this._active = false;
    this._scenarioTimers = [];
    this._resultCounter = 0;
  }

  get name() {
    return "simulated";
  }

  isSupported() {
    return true;
  }

  start() {
    this._sessionId += 1;
    this._active = true;
    this._setState(ENGINE_STATES.LISTENING);
    this.emit("start", { sessionId: this._sessionId });
    return true;
  }

  stop() {
    this.cancelScenario();
    const wasActive = this._active;
    this._active = false;
    this._sessionId += 1;
    this._setState(ENGINE_STATES.IDLE);
    if (wasActive) {
      this.emit("end", { sessionId: this._sessionId, manual: true });
    }
  }

  abort() {
    this.stop();
  }

  emitInterim(transcript, options = {}) {
    if (!this._active) return false;
    const sessionId = options.sessionId ?? this._sessionId;
    this.emit("result", {
      sessionId,
      resultIndex: this._resultCounter,
      transcript: String(transcript || ""),
      alternatives: options.alternatives || [String(transcript || "")],
      confidence: options.confidence ?? 0.78,
      isFinal: false,
      timestamp: options.timestamp ?? Date.now()
    });
    return true;
  }

  reviseInterim(transcript, options = {}) {
    // Revised interim replaces the same resultIndex hypothesis
    return this.emitInterim(transcript, options);
  }

  emitFinal(transcript, options = {}) {
    if (!this._active) return false;
    const sessionId = options.sessionId ?? this._sessionId;
    const idx = this._resultCounter++;
    this.emit("result", {
      sessionId,
      resultIndex: idx,
      transcript: String(transcript || ""),
      alternatives: options.alternatives || [String(transcript || "")],
      confidence: options.confidence ?? 0.94,
      isFinal: true,
      timestamp: options.timestamp ?? Date.now()
    });
    return true;
  }

  simulateUnexpectedEnd() {
    if (!this._active) return;
    const endedSession = this._sessionId;
    this._active = false;
    this._setState(ENGINE_STATES.IDLE);
    this.emit("end", { sessionId: endedSession, unexpected: true });
  }

  simulateError(code = "network") {
    const fatal = code === "not-allowed" || code === "service-not-allowed" || code === "audio-capture";
    if (fatal) {
      this._active = false;
      this._setState(ENGINE_STATES.ERROR);
    }
    this.emit("error", {
      sessionId: this._sessionId,
      code,
      fatal
    });
    if (fatal) {
      this.emit("end", { sessionId: this._sessionId, unexpected: true });
    }
  }

  simulatePermissionDenied() {
    this.simulateError("not-allowed");
  }

  /**
   * Plays a deterministic list of timestamped steps:
   * [{ atMs, type: 'interim'|'revise'|'final'|'end'|'error'|'silence', text?, code? }]
   */
  playScenario(steps, onStep = null, onComplete = null) {
    this.cancelScenario();
    if (!this._active) {
      this.start();
    }
    let maxDelay = 0;
    for (const step of steps) {
      const delay = Math.max(0, Number(step.atMs) || 0);
      if (delay > maxDelay) maxDelay = delay;
      const timer = setTimeout(() => {
        if (step.type === "interim") this.emitInterim(step.text, step);
        else if (step.type === "revise") this.reviseInterim(step.text, step);
        else if (step.type === "final") this.emitFinal(step.text, step);
        else if (step.type === "end") this.simulateUnexpectedEnd();
        else if (step.type === "error") this.simulateError(step.code || "network");
        else if (step.type === "permission-denied") this.simulatePermissionDenied();
        if (onStep) onStep(step);
      }, delay);
      this._scenarioTimers.push(timer);
    }
    const endTimer = setTimeout(() => {
      if (onComplete) onComplete();
    }, maxDelay + 120);
    this._scenarioTimers.push(endTimer);
  }

  cancelScenario() {
    for (const t of this._scenarioTimers) clearTimeout(t);
    this._scenarioTimers = [];
  }

  destroy() {
    this.cancelScenario();
    super.destroy();
  }
}
