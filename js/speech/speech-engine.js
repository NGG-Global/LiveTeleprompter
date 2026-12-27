/**
 * Abstract SpeechEngine interface so Web Speech API, SimulatedSpeechEngine,
 * or future local engines (e.g. Whisper via Transformers.js) can plug in seamlessly.
 */

export const ENGINE_STATES = Object.freeze({
  IDLE: "idle",
  STARTING: "starting",
  LISTENING: "listening",
  STOPPING: "stopping",
  ERROR: "error",
  UNSUPPORTED: "unsupported"
});

export class SpeechEngine {
  constructor(options = {}) {
    this.lang = options.lang || "he-IL";
    this.continuous = options.continuous ?? true;
    this.interimResults = options.interimResults ?? true;
    this.maxAlternatives = options.maxAlternatives ?? 3;
    this.state = ENGINE_STATES.IDLE;
    this._handlers = new Map();
  }

  get name() {
    return "abstract";
  }

  isSupported() {
    return false;
  }

  getState() {
    return this.state;
  }

  on(eventName, handler) {
    if (!this._handlers.has(eventName)) {
      this._handlers.set(eventName, new Set());
    }
    this._handlers.get(eventName).add(handler);
    return () => this.off(eventName, handler);
  }

  off(eventName, handler) {
    const set = this._handlers.get(eventName);
    if (set) set.delete(handler);
  }

  emit(eventName, payload) {
    const set = this._handlers.get(eventName);
    if (!set) return;
    for (const fn of set) {
      try { fn(payload); } catch { /* isolate listener error */ }
    }
  }

  _setState(nextState) {
    if (this.state === nextState) return;
    this.state = nextState;
    this.emit("statechange", { state: nextState });
  }

  start() {
    throw new Error("SpeechEngine.start() must be implemented by subclass");
  }

  stop() {
    throw new Error("SpeechEngine.stop() must be implemented by subclass");
  }

  abort() {
    this.stop();
  }

  destroy() {
    this._handlers.clear();
  }
}
