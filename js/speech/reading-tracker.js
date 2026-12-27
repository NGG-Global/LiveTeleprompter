/**
 * Intelligent Hebrew reading tracker & conversation resilience state machine.
 * Pure, DOM-independent module used identically in production and deterministic tests.
 */

import { buildScriptIndex, normalizeSpokenTranscript } from "./hebrew-normalizer.js";
import { alignWindow, findRecoveryWindows } from "./text-matcher.js";

export const TRACKER_STATES = Object.freeze({
  IDLE: "IDLE",
  LISTENING: "LISTENING",
  READING: "READING",
  DISCUSSION: "DISCUSSION",
  SILENCE: "SILENCE",
  RECOVERING: "RECOVERING",
  PAUSED: "PAUSED",
  MANUAL: "MANUAL",
  ERROR: "ERROR"
});

const SENSITIVITY_PRESETS = {
  conservative: {
    backwardWindow: 6,
    forwardWindow: 24,
    singleWordMinSim: 0.9,
    nearMinDistinctive: 1.25,
    shortSkipMinDistinctive: 2.0,
    largeSkipMinMatches: 4,
    largeSkipMinInformative: 3,
    largeSkipMinDistinctive: 3.1,
    interimCommitMinMatches: 3,
    interimCommitMinInformative: 2,
    ambiguityMarginMin: 0.45,
    silenceTimeoutMs: 4200
  },
  balanced: {
    backwardWindow: 7,
    forwardWindow: 28,
    singleWordMinSim: 0.85,
    nearMinDistinctive: 1.05,
    shortSkipMinDistinctive: 1.75,
    largeSkipMinMatches: 4,
    largeSkipMinInformative: 3,
    largeSkipMinDistinctive: 2.75,
    interimCommitMinMatches: 3,
    interimCommitMinInformative: 2,
    ambiguityMarginMin: 0.35,
    silenceTimeoutMs: 4500
  },
  responsive: {
    backwardWindow: 8,
    forwardWindow: 32,
    singleWordMinSim: 0.8,
    nearMinDistinctive: 0.85,
    shortSkipMinDistinctive: 1.5,
    largeSkipMinMatches: 4,
    largeSkipMinInformative: 3,
    largeSkipMinDistinctive: 2.5,
    interimCommitMinMatches: 2,
    interimCommitMinInformative: 2,
    ambiguityMarginMin: 0.28,
    silenceTimeoutMs: 5000
  }
};

export class ReadingTracker {
  constructor(options = {}) {
    this._listeners = new Set();
    this.sensitivity = options.sensitivity || "balanced";
    this.config = { ...SENSITIVITY_PRESETS[this.sensitivity] || SENSITIVITY_PRESETS.balanced };

    this.scriptIndex = buildScriptIndex([]);
    this.maxAllowedTokenIndex = -1;

    this.confirmedCursor = -1; // Last confirmed read token index (-1 = before token 0)
    this.provisionalCursor = -1;
    this.state = TRACKER_STATES.IDLE;
    this.confidence = 0;

    this.lastReliableReadingAt = 0;
    this.lastSpeechAt = 0;
    this.spokenBuffer = []; // Rolling recent finalized words
    this.unmatchedWordsCount = 0;
    this.consecutiveUnmatchedFinals = 0;

    this.lastDebugSnapshot = this._makeEmptySnapshot();
  }

  _makeEmptySnapshot() {
    return {
      rawTranscript: "",
      normalizedTranscript: "",
      isFinal: false,
      confirmedCursor: this.confirmedCursor,
      provisionalCursor: this.provisionalCursor,
      state: this.state,
      confidence: 0,
      bestCandidate: null,
      alternativeCandidate: null,
      searchWindow: [0, 0],
      matchedTokens: [],
      ignoredTokens: [],
      decision: "idle",
      reason: "ממתין לדיבור"
    };
  }

  subscribe(fn) {
    this._listeners.add(fn);
    return () => this._listeners.delete(fn);
  }

  _emit(event) {
    for (const fn of this._listeners) {
      try { fn(event, this.getSnapshot()); } catch { /* ignore */ }
    }
  }

  setSensitivity(preset) {
    if (SENSITIVITY_PRESETS[preset]) {
      this.sensitivity = preset;
      this.config = { ...SENSITIVITY_PRESETS[preset] };
    }
  }

  /**
   * Loads rendered tokens into the tracker and resets cursor.
   * `maxAllowedTokenIndex` enforces hard locked boundaries in Game mode.
   */
  loadTokens(tokens, options = {}) {
    this.scriptIndex = buildScriptIndex(tokens || []);
    const defaultMax = this.scriptIndex.length - 1;
    this.maxAllowedTokenIndex =
      typeof options.maxAllowedTokenIndex === "number"
        ? Math.min(defaultMax, options.maxAllowedTokenIndex)
        : defaultMax;
    this.confirmedCursor = typeof options.startCursor === "number" ? options.startCursor : -1;
    this.provisionalCursor = this.confirmedCursor;
    this.confidence = 0;
    this.spokenBuffer = [];
    this.unmatchedWordsCount = 0;
    this.consecutiveUnmatchedFinals = 0;
    this.lastDebugSnapshot = this._makeEmptySnapshot();
    this._emit({ type: "loaded" });
  }

  /**
   * Updates the hard forward boundary (e.g., when a game question is unlocked).
   */
  setMaxAllowedTokenIndex(index) {
    this.maxAllowedTokenIndex = Math.max(-1, Math.min(this.scriptIndex.length - 1, index));
    if (this.confirmedCursor > this.maxAllowedTokenIndex) {
      this.confirmedCursor = this.maxAllowedTokenIndex;
      this.provisionalCursor = this.confirmedCursor;
    }
  }

  /**
   * Clears pending speech/conversation context (used after game pause/question or restart).
   */
  clearSpeechContext() {
    this.spokenBuffer = [];
    this.unmatchedWordsCount = 0;
    this.consecutiveUnmatchedFinals = 0;
    this.provisionalCursor = this.confirmedCursor;
  }

  setState(nextState) {
    if (this.state === nextState) return;
    this.state = nextState;
    this.lastDebugSnapshot = { ...this.lastDebugSnapshot, state: nextState };
    this._emit({ type: "state", state: nextState });
  }

  /**
   * Explicit manual cursor repositioning by the user (click word, arrow keys, restart).
   * Always clears stale speech context and allows backward or forward jumps.
   */
  setManualCursor(tokenIndex) {
    const clamped = Math.max(-1, Math.min(this.maxAllowedTokenIndex, tokenIndex));
    this.confirmedCursor = clamped;
    this.provisionalCursor = clamped;
    this.clearSpeechContext();
    this.lastDebugSnapshot = {
      ...this.lastDebugSnapshot,
      confirmedCursor: this.confirmedCursor,
      provisionalCursor: this.provisionalCursor,
      decision: "manual",
      reason: "מיקום ידני על ידי המשתמש"
    };
    this._emit({ type: "cursor", confirmedCursor: this.confirmedCursor, provisionalCursor: this.provisionalCursor, manual: true });
  }

  getSnapshot() {
    return {
      confirmedCursor: this.confirmedCursor,
      provisionalCursor: this.provisionalCursor,
      state: this.state,
      confidence: this.confidence,
      maxAllowedTokenIndex: this.maxAllowedTokenIndex,
      totalTokens: this.scriptIndex.length,
      debug: this.lastDebugSnapshot
    };
  }

  /**
   * Processes an incoming speech transcript (interim or final).
   * @param {{ transcript: string, isFinal: boolean, confidence?: number, alternatives?: string[], timestamp?: number }} event
   */
  processSpeech(event) {
    const now = event.timestamp ?? Date.now();

    // Never move when paused, manual, idle, or errored
    if (
      this.state === TRACKER_STATES.PAUSED ||
      this.state === TRACKER_STATES.MANUAL ||
      this.state === TRACKER_STATES.IDLE ||
      this.state === TRACKER_STATES.ERROR
    ) {
      return this.getSnapshot();
    }

    if (this.scriptIndex.length === 0 || this.maxAllowedTokenIndex < 0) {
      return this.getSnapshot();
    }

    const rawTranscript = String(event.transcript || "").trim();
    const isFinal = Boolean(event.isFinal);
    const words = normalizeSpokenTranscript(rawTranscript);

    if (words.length === 0) {
      return this.getSnapshot();
    }

    // Prune stale buffer if there was a long pause before this speech
    if (this.lastSpeechAt > 0 && now - this.lastSpeechAt > this.config.silenceTimeoutMs) {
      this.spokenBuffer = [];
    }
    this.lastSpeechAt = now;

    // Build candidate spoken word sequences to test:
    // 1. Just the current utterance (cleanest when resuming right after unrelated chat!)
    // 2. Tail of committed buffer + current utterance (helps slow word-by-word reading)
    const combinedWords = [...this.spokenBuffer.slice(-6), ...words].slice(-12);
    const currentUtteranceSlice = words.slice(-12);

    const anchor = this.confirmedCursor;
    const windowStart = Math.max(0, anchor - this.config.backwardWindow);
    const windowEnd = Math.min(this.maxAllowedTokenIndex, Math.max(0, anchor) + this.config.forwardWindow);

    let alignment = alignWindow(this.scriptIndex, currentUtteranceSlice, {
      windowStart,
      windowEnd,
      anchorCursor: anchor
    });

    // Also test combined buffer when not in deep discussion and buffer adds context
    if (
      this.state !== TRACKER_STATES.DISCUSSION &&
      combinedWords.length > currentUtteranceSlice.length
    ) {
      const combinedAlign = alignWindow(this.scriptIndex, combinedWords, {
        windowStart,
        windowEnd,
        anchorCursor: anchor
      });
      if (
        combinedAlign.best &&
        (!alignment.best || combinedAlign.best.adjustedScore > alignment.best.adjustedScore + 0.15)
      ) {
        alignment = combinedAlign;
      }
    }

    // Check alternative ASR hypotheses if primary alignment is weak
    if (
      Array.isArray(event.alternatives) &&
      event.alternatives.length > 1 &&
      (!alignment.best || alignment.best.distinctiveScore < 1.3)
    ) {
      for (let a = 1; a < Math.min(3, event.alternatives.length); a++) {
        const altWords = normalizeSpokenTranscript(event.alternatives[a]).slice(-12);
        if (altWords.length === 0) continue;
        const altAlign = alignWindow(this.scriptIndex, altWords, {
          windowStart,
          windowEnd,
          anchorCursor: anchor
        });
        if (
          altAlign.best &&
          (!alignment.best || altAlign.best.adjustedScore > alignment.best.adjustedScore + 0.25)
        ) {
          alignment = altAlign;
        }
      }
    }

    // Evaluate the candidate against strict acceptance policy
    let evalResult = this._evaluateCandidate(alignment.best, alignment.alternative, {
      isFinal,
      anchor,
      isRecoverySearch: false
    });

    // If unmatched in active window on a final utterance with enough distinctive words,
    // probe inverted-index recovery windows (for intentional large skips beyond forwardWindow)
    if (
      !evalResult.accepted &&
      isFinal &&
      currentUtteranceSlice.length >= this.config.largeSkipMinMatches &&
      windowEnd < this.maxAllowedTokenIndex
    ) {
      const recWindows = findRecoveryWindows(this.scriptIndex, currentUtteranceSlice, {
        minTokenIndex: Math.max(0, windowEnd - 3),
        maxTokenIndex: this.maxAllowedTokenIndex,
        minDistinctHits: this.config.largeSkipMinInformative
      });

      for (const rw of recWindows) {
        const recAlign = alignWindow(this.scriptIndex, currentUtteranceSlice, {
          windowStart: rw.windowStart,
          windowEnd: rw.windowEnd,
          anchorCursor: anchor
        });
        const recEval = this._evaluateCandidate(recAlign.best, recAlign.alternative, {
          isFinal: true,
          anchor,
          isRecoverySearch: true
        });
        if (recEval.accepted) {
          alignment = recAlign;
          evalResult = recEval;
          break;
        }
      }
    }

    // Apply decision to tracker state and cursors
    const prevConfirmed = this.confirmedCursor;
    const prevProvisional = this.provisionalCursor;

    if (evalResult.accepted) {
      const targetEnd = Math.min(this.maxAllowedTokenIndex, alignment.best.endTokenIndex);
      this.confidence = evalResult.confidence;
      this.lastReliableReadingAt = now;
      this.unmatchedWordsCount = 0;
      this.consecutiveUnmatchedFinals = 0;

      if (this.state !== TRACKER_STATES.READING) {
        this.state = TRACKER_STATES.READING;
      }

      if (targetEnd > this.confirmedCursor) {
        this.provisionalCursor = Math.max(this.provisionalCursor, targetEnd);
        if (evalResult.commit) {
          this.confirmedCursor = targetEnd;
          this.provisionalCursor = targetEnd;
        }
      } else {
        // Repeated word/sentence at or behind confirmedCursor:
        // Recognize reading activity, keep cursor stationary (never move confirmedCursor backward automatically)
        this.provisionalCursor = this.confirmedCursor;
      }

      if (isFinal) {
        // Keep a concise tail of on-script words for slow readers
        this.spokenBuffer = [...this.spokenBuffer, ...words].slice(-10);
      }
    } else {
      // Candidate rejected -> do NOT move confirmedCursor
      this.confidence = evalResult.confidence;
      this.provisionalCursor = this.confirmedCursor;

      if (isFinal) {
        this.unmatchedWordsCount += words.length;
        this.consecutiveUnmatchedFinals += 1;

        if (this.unmatchedWordsCount >= 4 || this.consecutiveUnmatchedFinals >= 2) {
          this.state = TRACKER_STATES.DISCUSSION;
          // Discard stale conversational chatter so returning to script is clean and instant
          this.spokenBuffer = [];
        } else {
          this.spokenBuffer = [...this.spokenBuffer, ...words].slice(-6);
        }
      } else if (words.length >= 6 && this.state === TRACKER_STATES.READING) {
        // Long unmatched interim stream hints discussion started
        if (this.unmatchedWordsCount + words.length >= 8) {
          this.state = TRACKER_STATES.DISCUSSION;
        }
      }
    }

    // Update debug snapshot
    this.lastDebugSnapshot = {
      rawTranscript,
      normalizedTranscript: words.join(" "),
      isFinal,
      confirmedCursor: this.confirmedCursor,
      provisionalCursor: this.provisionalCursor,
      state: this.state,
      confidence: Number(this.confidence.toFixed(3)),
      bestCandidate: alignment.best
        ? {
            range: `${alignment.best.startTokenIndex}–${alignment.best.endTokenIndex}`,
            matchedCount: alignment.best.matchedCount,
            informativeCount: alignment.best.informativeCount,
            distinctiveScore: alignment.best.distinctiveScore,
            adjustedScore: alignment.best.adjustedScore,
            distance: alignment.best.distanceFromExpected
          }
        : null,
      alternativeCandidate: alignment.alternative
        ? {
            range: `${alignment.alternative.startTokenIndex}–${alignment.alternative.endTokenIndex}`,
            adjustedScore: alignment.alternative.adjustedScore
          }
        : null,
      searchWindow: [alignment.windowStart, alignment.windowEnd],
      matchedTokens: alignment.best ? alignment.best.matchedTokens : [],
      ignoredTokens: alignment.best ? alignment.best.ignoredTokens : words,
      decision: evalResult.accepted
        ? (evalResult.commit ? "accepted-commit" : "accepted-provisional")
        : "rejected",
      reason: evalResult.reason
    };

    if (this.confirmedCursor !== prevConfirmed || this.provisionalCursor !== prevProvisional) {
      this._emit({
        type: "cursor",
        confirmedCursor: this.confirmedCursor,
        provisionalCursor: this.provisionalCursor,
        manual: false
      });
    } else {
      this._emit({ type: "update" });
    }

    return this.getSnapshot();
  }

  /**
   * Evaluates whether an alignment candidate has sufficient evidence to accept and/or commit.
   */
  _evaluateCandidate(best, alternative, { isFinal, anchor, isRecoverySearch }) {
    if (!best) {
      return {
        accepted: false,
        commit: false,
        confidence: 0,
        reason: "אין התאמה בחלון החיפוש הפעיל"
      };
    }

    const cfg = this.config;
    const dist = best.distanceFromExpected;
    const margin = alternative ? best.adjustedScore - alternative.adjustedScore : 99;

    // 1. Never advance based only on common stop words (unless >=4 exact contiguous words at distance 0)
    if (best.informativeCount === 0) {
      const strongStopRun = dist === 0 && best.matchedCount >= 4 && best.avgSimilarity >= 0.95;
      if (!strongStopRun) {
        return {
          accepted: false,
          commit: false,
          confidence: 0.15,
          reason: "נדחה: התאמה רק על מילים שכיחות ללא מילה מבחינה"
        };
      }
    }

    // 2. Reject sparse/noisy alignments with excessive unrelated words inside the span
    if (best.matchedCount >= 2 && best.spokenCoverage < 0.45 && best.extraSpokenWords > best.matchedCount) {
      return {
        accepted: false,
        commit: false,
        confidence: 0.22,
        reason: "נדחה: יותר מדי מילים לא קשורות בין ההתאמות"
      };
    }

    // 3. Backward / repetition match (already confirmed)
    if (best.endTokenIndex <= anchor) {
      if (best.matchedCount >= 2 && best.informativeCount >= 1) {
        return {
          accepted: true,
          commit: false,
          confidence: Math.min(0.95, 0.55 + best.distinctiveScore * 0.12),
          reason: "זוהתה חזרה על טקסט שכבר נקרא — הסמן נשאר במקומו"
        };
      }
      return {
        accepted: false,
        commit: false,
        confidence: 0.2,
        reason: "נדחה: התאמה חלשה מאחורי הסמן"
      };
    }

    // 4. Ambiguity check between competing candidates (prevents jumping to repeated phrases)
    if (alternative && dist >= 3 && margin < cfg.ambiguityMarginMin) {
      return {
        accepted: false,
        commit: false,
        confidence: 0.3,
        reason: "נדחה: עמימות בין שני מועמדים דומים בתסריט"
      };
    }

    // 5. Distance-tiered evidence thresholds
    // Tier A: Immediate continuation (distance -2 .. +2 from expected next token)
    if (dist <= 2) {
      // Single distinctive word right at expected next token (or +1 over a stop word)
      if (best.matchedCount === 1) {
        const rightOnTarget = dist === 0 || (dist === 1 && best.jumpDistance <= 2);
        const strongSingle =
          rightOnTarget &&
          best.informativeCount === 1 &&
          best.avgSimilarity >= cfg.singleWordMinSim &&
          best.distinctiveScore >= 0.72;
        if (!strongSingle) {
          return {
            accepted: false,
            commit: false,
            confidence: 0.25,
            reason: "נדחה: מילה בודדת אינה מספקת לדילוג"
          };
        }
        return {
          accepted: true,
          commit: isFinal,
          confidence: Math.min(0.88, best.avgSimilarity * 0.9),
          reason: isFinal ? "התקבל: מילה מבחינה מדויקת בהמשך ישיר" : "זמני: מילה מבחינה בהמשך ישיר"
        };
      }

      // 2+ matched words right near expected cursor
      if (best.distinctiveScore >= cfg.nearMinDistinctive && best.avgSimilarity >= 0.76) {
        const shouldCommit =
          isFinal ||
          (best.matchedCount >= cfg.interimCommitMinMatches &&
            best.informativeCount >= cfg.interimCommitMinInformative &&
            best.avgSimilarity >= 0.85);
        return {
          accepted: true,
          commit: shouldCommit,
          confidence: Math.min(0.99, 0.62 + best.distinctiveScore * 0.11),
          reason: shouldCommit ? "התקבל: רצף קריאה ברור בהמשך הסמן" : "זמני: מעקב ביניים בהמשך הסמן"
        };
      }

      return {
        accepted: false,
        commit: false,
        confidence: 0.35,
        reason: "נדחה: ציון התאמה נמוך מדי להמשך"
      };
    }

    // Tier B: Short intentional skip (distance 3 .. 7)
    if (dist <= 7) {
      const ok =
        best.matchedCount >= 2 &&
        best.informativeCount >= 2 &&
        best.distinctiveScore >= cfg.shortSkipMinDistinctive &&
        best.avgSimilarity >= 0.82 &&
        best.skippedScriptWords <= 2;

      if (!ok) {
        return {
          accepted: false,
          commit: false,
          confidence: 0.32,
          reason: "נדחה: אין מספיק ראיות לדילוג קצר קדימה"
        };
      }

      const shouldCommit = isFinal || (best.matchedCount >= 4 && best.informativeCount >= 3);
      return {
        accepted: true,
        commit: shouldCommit,
        confidence: Math.min(0.94, 0.58 + best.distinctiveScore * 0.1),
        reason: "התקבל: דילוג קצר מאומת במספר מילים מבחינות"
      };
    }

    // Tier C: Medium / Large skip (distance >= 8, including mentions of future names/answers!)
    // Requires strong multi-word reading evidence so mentioning a future name like "באז אולדרין" NEVER jumps.
    const requiredMatches = isRecoverySearch ? cfg.largeSkipMinMatches : cfg.largeSkipMinMatches;
    const requiredInformative = cfg.largeSkipMinInformative;
    const requiredDistinctive = isRecoverySearch
      ? cfg.largeSkipMinDistinctive + 0.2
      : cfg.largeSkipMinDistinctive;

    const strongJump =
      isFinal &&
      best.matchedCount >= requiredMatches &&
      best.informativeCount >= requiredInformative &&
      best.distinctiveScore >= requiredDistinctive &&
      best.avgSimilarity >= 0.84 &&
      best.skippedScriptWords <= 2 &&
      (!alternative || margin >= 0.55);

    if (!strongJump) {
      return {
        accepted: false,
        commit: false,
        confidence: 0.25,
        reason: `נדחה: אזכור מרוחק (${dist} מילים קדימה) ללא רצף קריאה מספק — מניעת קפיצת שווא`
      };
    }

    return {
      accepted: true,
      commit: true,
      confidence: Math.min(0.95, 0.65 + best.distinctiveScore * 0.08),
      reason: `התקבל: דילוג מכוון מאומת (${best.matchedCount} מילים, ${best.informativeCount} מבחינות)`
    };
  }

  /**
   * Periodic timer hook for silence detection and stale discussion recovery.
   */
  tick(now = Date.now()) {
    if (
      this.state === TRACKER_STATES.PAUSED ||
      this.state === TRACKER_STATES.MANUAL ||
      this.state === TRACKER_STATES.IDLE ||
      this.state === TRACKER_STATES.ERROR
    ) {
      return this.state;
    }

    const silenceMs = this.config.silenceTimeoutMs;

    if (this.state === TRACKER_STATES.READING) {
      if (this.lastReliableReadingAt > 0 && now - this.lastReliableReadingAt >= silenceMs) {
        this.spokenBuffer = [];
        this.setState(TRACKER_STATES.SILENCE);
      }
    } else if (this.state === TRACKER_STATES.DISCUSSION) {
      if (this.lastSpeechAt > 0 && now - this.lastSpeechAt >= silenceMs) {
        this.spokenBuffer = [];
        this.unmatchedWordsCount = 0;
        this.consecutiveUnmatchedFinals = 0;
        this.setState(TRACKER_STATES.RECOVERING);
      }
    }

    return this.state;
  }

  /**
   * Called when recognition engine unexpectedly restarts while actively listening.
   */
  onRecognitionRestarted() {
    this.spokenBuffer = [];
    this.provisionalCursor = this.confirmedCursor;
    if (
      this.state === TRACKER_STATES.READING ||
      this.state === TRACKER_STATES.DISCUSSION ||
      this.state === TRACKER_STATES.SILENCE
    ) {
      this.setState(TRACKER_STATES.RECOVERING);
    }
  }
}
