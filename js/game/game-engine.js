/**
 * Pure, DOM-independent Game Engine state machine.
 * Enforces strict question boundaries: unrevealed hints, unrevealed answers,
 * and post-question continuations are NEVER returned in getViewState() until explicitly unlocked.
 */

export const GAME_PHASES = Object.freeze({
  NARRATION: "NARRATION",
  PAUSE_GATE: "PAUSE_GATE",
  QUESTION_LOCKED: "QUESTION_LOCKED",
  ANSWER_REVEALED: "ANSWER_REVEALED",
  CONTINUATION: "CONTINUATION",
  ROUND_COMPLETE: "ROUND_COMPLETE",
  GAME_COMPLETE: "GAME_COMPLETE"
});

export class GameEngine {
  constructor(parsedGame) {
    this.rounds = parsedGame?.rounds || [];
    this.currentRoundIndex = 0;
    this.unlockedBlockIndex = 0; // Highest block index currently unlocked in current round
    this.phase = GAME_PHASES.NARRATION;

    // Per-question reveal state keyed by block.id
    this._questionState = new Map();
    this._listeners = new Set();

    if (this.rounds.length > 0) {
      this._enterRound(0);
    } else {
      this.phase = GAME_PHASES.GAME_COMPLETE;
    }
  }

  subscribe(fn) {
    this._listeners.add(fn);
    return () => this._listeners.delete(fn);
  }

  _emit(reason = "update") {
    const view = this.getViewState();
    for (const fn of this._listeners) {
      try { fn(view, reason); } catch { /* ignore */ }
    }
  }

  _getQState(questionBlock) {
    if (!this._questionState.has(questionBlock.id)) {
      this._questionState.set(questionBlock.id, {
        revealedHints: 0,
        answerRevealed: false,
        continuationUnlocked: false
      });
    }
    return this._questionState.get(questionBlock.id);
  }

  _enterRound(roundIndex) {
    if (roundIndex < 0 || roundIndex >= this.rounds.length) {
      this.phase = GAME_PHASES.GAME_COMPLETE;
      return;
    }
    this.currentRoundIndex = roundIndex;
    this.unlockedBlockIndex = 0;

    // Advance automatically across initial narration/image blocks until we hit a gate (pause or question)
    this._advanceToNextGate(0);
  }

  /**
   * Unlocks consecutive narration/image blocks starting from `startIdx` and stops
   * immediately when reaching a `pause` or `question` block (never crossing it!).
   */
  _advanceToNextGate(startIdx) {
    const round = this.rounds[this.currentRoundIndex];
    if (!round || round.blocks.length === 0) {
      this.phase = GAME_PHASES.ROUND_COMPLETE;
      return;
    }

    let idx = startIdx;
    while (idx < round.blocks.length) {
      const blk = round.blocks[idx];
      if (blk.type === "pause") {
        this.unlockedBlockIndex = idx;
        this.phase = GAME_PHASES.PAUSE_GATE;
        return;
      }
      if (blk.type === "question") {
        this.unlockedBlockIndex = idx;
        const qs = this._getQState(blk);
        if (qs.continuationUnlocked) {
          // Already unlocked this question previously
          idx += 1;
          continue;
        }
        this.phase = qs.answerRevealed ? GAME_PHASES.ANSWER_REVEALED : GAME_PHASES.QUESTION_LOCKED;
        return;
      }
      idx += 1;
    }

    // Reached end of blocks in this round
    this.unlockedBlockIndex = round.blocks.length - 1;
    this.phase = GAME_PHASES.ROUND_COMPLETE;
  }

  getCurrentRound() {
    return this.rounds[this.currentRoundIndex] || null;
  }

  getActiveGateBlock() {
    const round = this.getCurrentRound();
    if (!round) return null;
    const blk = round.blocks[this.unlockedBlockIndex];
    if (blk && (blk.type === "question" || blk.type === "pause")) {
      return blk;
    }
    return null;
  }

  /**
   * Explicit action: unlock a [PAUSE] gate and continue narration.
   */
  continueFromPause() {
    if (this.phase !== GAME_PHASES.PAUSE_GATE) return false;
    this._advanceToNextGate(this.unlockedBlockIndex + 1);
    this._emit("continue-pause");
    return true;
  }

  /**
   * Explicit action: reveal next hint for active question.
   */
  revealHint() {
    const q = this.getActiveGateBlock();
    if (!q || q.type !== "question") return false;
    const qs = this._getQState(q);
    if (qs.revealedHints >= q.hints.length) return false;
    qs.revealedHints += 1;
    this._emit("hint-revealed");
    return true;
  }

  /**
   * Explicit action: reveal the concealed answer for active question.
   */
  revealAnswer() {
    const q = this.getActiveGateBlock();
    if (!q || q.type !== "question") return false;
    const qs = this._getQState(q);
    if (qs.answerRevealed) return false;
    qs.answerRevealed = true;
    this.phase = GAME_PHASES.ANSWER_REVEALED;
    this._emit("answer-revealed");
    return true;
  }

  /**
   * Explicit action: unlock [CONTINUE] narration (if any) and advance after answer reveal.
   * Requires answer to be revealed first!
   */
  continueAfterAnswer() {
    const q = this.getActiveGateBlock();
    if (!q || q.type !== "question") return false;
    const qs = this._getQState(q);
    if (!qs.answerRevealed) return false;

    qs.continuationUnlocked = true;
    const round = this.getCurrentRound();
    const hasMoreBlocks = this.unlockedBlockIndex + 1 < round.blocks.length;

    if (hasMoreBlocks) {
      this._advanceToNextGate(this.unlockedBlockIndex + 1);
    } else if (q.continueText) {
      this.phase = GAME_PHASES.CONTINUATION;
    } else {
      this.phase = GAME_PHASES.ROUND_COMPLETE;
    }
    this._emit("continue-after-answer");
    return true;
  }

  /**
   * Explicit action: advance to next round (or finish game after final round).
   */
  nextRound() {
    if (this.currentRoundIndex + 1 < this.rounds.length) {
      this._enterRound(this.currentRoundIndex + 1);
      this._emit("next-round");
      return true;
    }
    this.phase = GAME_PHASES.GAME_COMPLETE;
    this._emit("game-complete");
    return true;
  }

  /**
   * Re-focuses the active or most recent question in the current round.
   */
  returnToQuestion() {
    const round = this.getCurrentRound();
    if (!round) return null;
    for (let i = this.unlockedBlockIndex; i >= 0; i--) {
      if (round.blocks[i].type === "question") {
        this._emit("focus-question");
        return round.blocks[i].id;
      }
    }
    return null;
  }

  finishGame() {
    this.phase = GAME_PHASES.GAME_COMPLETE;
    this._emit("game-complete");
  }

  restartGame() {
    this._questionState.clear();
    if (this.rounds.length > 0) {
      this._enterRound(0);
    } else {
      this.phase = GAME_PHASES.GAME_COMPLETE;
    }
    this._emit("restart");
  }

  /**
   * Returns a safe, sanitized snapshot of ONLY the visible content allowed at this moment.
   * Unrevealed hints, unrevealed answers, and locked continuations are strictly omitted!
   */
  getViewState() {
    const round = this.getCurrentRound();
    if (!round || this.phase === GAME_PHASES.GAME_COMPLETE) {
      return {
        phase: GAME_PHASES.GAME_COMPLETE,
        roundIndex: this.currentRoundIndex,
        totalRounds: this.rounds.length,
        roundTitle: "",
        visibleItems: [],
        hasNextRound: false,
        isVoiceBoundaryLocked: true,
        activeQuestionId: null
      };
    }

    const visibleItems = [];
    let activeQuestionId = null;

    for (let i = 0; i <= this.unlockedBlockIndex && i < round.blocks.length; i++) {
      const blk = round.blocks[i];

      if (blk.type === "narration") {
        visibleItems.push({
          type: "narration",
          blockIndex: i,
          text: blk.text
        });
      } else if (blk.type === "image") {
        visibleItems.push({
          type: "image",
          blockIndex: i,
          url: blk.url
        });
      } else if (blk.type === "pause") {
        const isCurrentGate = i === this.unlockedBlockIndex && this.phase === GAME_PHASES.PAUSE_GATE;
        if (isCurrentGate) {
          visibleItems.push({ type: "pause", blockIndex: i, active: true });
        }
      } else if (blk.type === "question") {
        const qs = this._getQState(blk);
        const isCurrentGate = i === this.unlockedBlockIndex && !qs.continuationUnlocked;
        if (isCurrentGate) activeQuestionId = blk.id;

        // Build strictly sanitized question item — NEVER include unrevealed answer or unrevealed hints!
        const safeQuestion = {
          type: "question",
          id: blk.id,
          blockIndex: i,
          questionText: blk.questionText,
          points: blk.points,
          timerSeconds: blk.timerSeconds ?? blk.defaultTimerSeconds ?? 30,
          hasExplicitTimer: blk.timerSeconds !== null,
          targetPlayer: blk.targetPlayer,
          totalHints: blk.hints.length,
          revealedHints: blk.hints.slice(0, qs.revealedHints),
          hasMoreHints: qs.revealedHints < blk.hints.length,
          answerRevealed: qs.answerRevealed,
          continuationUnlocked: qs.continuationUnlocked,
          hasContinueText: Boolean(blk.continueText),
          isActiveGate: isCurrentGate
        };

        if (qs.answerRevealed) {
          safeQuestion.answerText = blk.answerText;
        }

        visibleItems.push(safeQuestion);

        // Only expose continuation narration AFTER explicit user continuation!
        if (qs.continuationUnlocked && blk.continueText) {
          visibleItems.push({
            type: "narration",
            blockIndex: i,
            isContinuation: true,
            text: blk.continueText
          });
        }
      }
    }

    const isVoiceBoundaryLocked =
      this.phase === GAME_PHASES.PAUSE_GATE ||
      this.phase === GAME_PHASES.QUESTION_LOCKED ||
      this.phase === GAME_PHASES.ANSWER_REVEALED;

    return {
      phase: this.phase,
      roundIndex: this.currentRoundIndex,
      totalRounds: this.rounds.length,
      roundTitle: round.title,
      visibleItems,
      hasNextRound: this.currentRoundIndex + 1 < this.rounds.length,
      isVoiceBoundaryLocked,
      activeQuestionId
    };
  }
}
