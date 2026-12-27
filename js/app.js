/**
 * חורים — Application Composition Root (js/app.js).
 * Wires Editor, Library, Settings, Privacy Consent, Teleprompter, Speech Recognition,
 * ReadingTracker, GameEngine, Timer, ScoreManager, and optional ?debug=1 DebugPanel.
 */

import { SettingsManager, HIGHLIGHT_SWATCHES, PLAYER_COLORS } from "./settings.js";
import { ScriptStorage } from "./storage.js";
import { ViewRouter, isDebugModeEnabled } from "./router.js";
import { ScriptEditorController } from "./editor/editor.js";
import { LibraryModal } from "./library/library.js";
import { TeleprompterRenderer } from "./teleprompter/renderer.js";
import { TeleprompterScroller } from "./teleprompter/scroller.js";
import { TeleprompterControls } from "./teleprompter/controls.js";
import { ReadingTracker, TRACKER_STATES } from "./speech/reading-tracker.js";
import { WebSpeechEngine } from "./speech/web-speech-engine.js";
import { SimulatedSpeechEngine } from "./speech/simulated-speech-engine.js";
import { RecognitionController, RECOGNITION_STATUS } from "./speech/recognition-controller.js";
import { GameEngine, GAME_PHASES } from "./game/game-engine.js";
import { GameTimer } from "./game/timer.js";
import { ScoreManager } from "./game/scoring.js";
import { DebugPanel } from "./debug/debug-panel.js";
import { el, clearElement, createIcon, showToast } from "./utils/dom.js";
import { announce } from "./utils/accessibility.js";

class HorimApp {
  constructor() {
    this.settingsManager = new SettingsManager();
    this.settingsManager.applyToDocument();

    this.storage = new ScriptStorage();
    this.router = new ViewRouter({
      home: document.getElementById("view-home"),
      player: document.getElementById("view-player")
    });

    // Playback state
    this.activeSession = null; // { mode, title, content, parsedGame }
    this.isPlaying = false;
    this.manualAutoScrollMode = false;
    this.usingSimulatedEngine = false;
    this.gameEngine = null;

    // Speech stack
    this.webSpeechEngine = new WebSpeechEngine({ lang: "he-IL", continuous: true, interimResults: true, maxAlternatives: 3 });
    this.simulatedEngine = new SimulatedSpeechEngine({ lang: "he-IL" });
    this.tracker = new ReadingTracker({ sensitivity: this.settingsManager.get("voiceSensitivity") });
    this.recognition = new RecognitionController({
      engine: this.webSpeechEngine,
      tracker: this.tracker,
      autoRestart: this.settingsManager.get("autoRestartRecognition"),
      onStatusChange: () => this._updateStatusHud(),
      onError: (err) => this._handleSpeechError(err)
    });

    // Game stack
    this.scoreManager = new ScoreManager(this.settingsManager.get("players"));
    this.scoreManager.setEnabled(this.settingsManager.get("scoringEnabled"));
    this.gameTimer = new GameTimer(this.settingsManager.get("defaultTimerDuration"), {
      soundEnabled: this.settingsManager.get("timerSoundEnabled"),
      onTick: (state) => this._updateLiveTimerDom(state),
      onFinish: () => {
        showToast("הזמן נגמר!", "info");
        announce("הזמן נגמר");
      }
    });

    // Teleprompter stack
    this.viewportEl = document.getElementById("tp-viewport");
    this.stageEl = document.getElementById("tp-stage");
    this.renderer = new TeleprompterRenderer(this.stageEl, {
      onTokenClick: (idx) => this._handleManualTokenSelect(idx)
    });
    this.scroller = new TeleprompterScroller(this.viewportEl, this.renderer, this.settingsManager.getAll());
    this.controls = new TeleprompterControls({
      rootEl: document.getElementById("view-player"),
      controlsWrapEl: document.getElementById("tp-controls-wrap"),
      autoHide: this.settingsManager.get("autoHideControls"),
      keepScreenAwake: this.settingsManager.get("keepScreenAwake"),
      callbacks: {
        onTogglePlay: () => this.togglePlayPause(),
        onToggleMic: () => this.toggleMicrophone(),
        onNextSentence: () => this.jumpSentence(1),
        onPrevSentence: () => this.jumpSentence(-1),
        onStepForward: () => this.stepTokens(1),
        onStepBackward: () => this.stepTokens(-1),
        onFontIncrease: () => this.adjustFontSize(4),
        onFontDecrease: () => this.adjustFontSize(-4),
        onEscape: () => this._closeActiveModals()
      }
    });

    // Hydrate static icon slots
    this._hydrateIcons();

    // Compatibility banner on home if Web Speech API unsupported
    const compatBanner = document.getElementById("compat-banner");
    if (compatBanner && !this.webSpeechEngine.isSupported()) {
      compatBanner.hidden = false;
    }

    // Editor & Library
    this.libraryModal = new LibraryModal({
      storage: this.storage,
      onOpenScript: (script) => {
        this.editor.loadScript(script);
        showToast(`נפתח התסריט "${script.title}".`, "info");
      }
    });

    this.editor = new ScriptEditorController({
      storage: this.storage,
      settingsManager: this.settingsManager,
      onLaunch: (sessionData) => this.startSession(sessionData),
      onOpenSyntaxGuide: () => this.openSyntaxGuideModal(),
      onOpenPlayersSetup: () => this.openSettingsModal("game")
    });

    this._bindGlobalControls();
    this._bindSubscriptions();

    // Developer Debug Panel (?debug=1)
    if (isDebugModeEnabled()) {
      this.debugPanel = new DebugPanel({
        tracker: this.tracker,
        recognitionController: this.recognition,
        simulatedEngine: this.simulatedEngine,
        onEnableSimulation: () => this._switchToSimulatedSpeech(),
        onResetTracker: () => this.restartReading()
      });
      // Expose read/sim hook exclusively in debug mode
      window.__horimDebug = {
        app: this,
        tracker: this.tracker,
        simulatedEngine: this.simulatedEngine,
        recognition: this.recognition,
        enableSimulation: () => this._switchToSimulatedSpeech()
      };
    }
  }

  _hydrateIcons() {
    document.querySelectorAll(".icon-slot[data-icon]").forEach((slot) => {
      clearElement(slot);
      slot.appendChild(createIcon(slot.dataset.icon, 18));
    });
  }

  _bindGlobalControls() {
    document.getElementById("btn-open-library")?.addEventListener("click", () => this.libraryModal.open());
    document.getElementById("btn-open-settings-header")?.addEventListener("click", () => this.openSettingsModal());
    document.getElementById("btn-open-settings")?.addEventListener("click", () => this.openSettingsModal());

    // Player floating toolbar buttons
    document.getElementById("ctrl-play-pause")?.addEventListener("click", () => this.togglePlayPause());
    document.getElementById("ctrl-mic")?.addEventListener("click", () => this.toggleMicrophone());
    document.getElementById("ctrl-autoscroll")?.addEventListener("click", () => this.toggleManualAutoScroll());
    document.getElementById("ctrl-prev-para")?.addEventListener("click", () => this.jumpParagraph(-1));
    document.getElementById("ctrl-prev-sent")?.addEventListener("click", () => this.jumpSentence(-1));
    document.getElementById("ctrl-next-sent")?.addEventListener("click", () => this.jumpSentence(1));
    document.getElementById("ctrl-next-para")?.addEventListener("click", () => this.jumpParagraph(1));
    document.getElementById("ctrl-restart")?.addEventListener("click", () => this.restartReading());
    document.getElementById("ctrl-font-dec")?.addEventListener("click", () => this.adjustFontSize(-4));
    document.getElementById("ctrl-font-inc")?.addEventListener("click", () => this.adjustFontSize(4));
    document.getElementById("ctrl-fullscreen")?.addEventListener("click", () => this.controls.toggleFullscreen());
    document.getElementById("ctrl-settings")?.addEventListener("click", () => this.openSettingsModal());
    document.getElementById("ctrl-exit")?.addEventListener("click", () => this.exitSession());
    document.getElementById("tp-error-close")?.addEventListener("click", () => this._hideErrorBanner());

    const speedRange = document.getElementById("ctrl-speed-range");
    if (speedRange) {
      speedRange.value = String(this.settingsManager.get("manualScrollSpeed"));
      speedRange.addEventListener("input", () => {
        const val = Number(speedRange.value);
        this.settingsManager.update({ manualScrollSpeed: val });
      });
    }
  }

  _bindSubscriptions() {
    this.settingsManager.subscribe((settings) => {
      this.scroller.configure(settings);
      this.tracker.setSensitivity(settings.voiceSensitivity);
      this.recognition.setAutoRestart(settings.autoRestartRecognition);
      this.controls.configure({
        autoHide: settings.autoHideControls,
        keepScreenAwake: settings.keepScreenAwake
      });
      this.scoreManager.setEnabled(settings.scoringEnabled);
      this.scoreManager.setPlayers(settings.players);
      this.gameTimer.soundEnabled = settings.timerSoundEnabled;

      const progTrack = document.getElementById("tp-progress-track");
      if (progTrack) progTrack.hidden = !settings.showProgressBar;

      const speedRange = document.getElementById("ctrl-speed-range");
      if (speedRange) speedRange.value = String(settings.manualScrollSpeed);

      if (this.activeSession?.mode === "game") {
        this._renderScoreboard();
      }
    });

    this.scoreManager.subscribe(() => {
      if (this.activeSession?.mode === "game") {
        this._renderScoreboard();
      }
    });

    this.tracker.subscribe((ev, snap) => {
      this.renderer.updateHighlight(snap.confirmedCursor, snap.provisionalCursor);
      this._updateProgressBar(snap.confirmedCursor, snap.totalTokens);
      this._updateStatusHud();

      if (ev.type === "cursor" && !this.manualAutoScrollMode) {
        const targetTok = snap.confirmedCursor >= 0 ? snap.confirmedCursor : 0;
        this.scroller.scrollToToken(targetTok, { immediate: false });
      }
    });
  }

  // ========================
  // SESSION LIFECYCLE
  // ========================

  async startSession(sessionData) {
    this.activeSession = sessionData;
    this.isPlaying = false;
    this.manualAutoScrollMode = false;
    this._hideErrorBanner();

    const progTrack = document.getElementById("tp-progress-track");
    if (progTrack) progTrack.hidden = !this.settingsManager.get("showProgressBar");

    const roundBadge = document.getElementById("tp-round-badge");
    const scoreboard = document.getElementById("tp-scoreboard");

    if (sessionData.mode === "game" && sessionData.parsedGame) {
      this.scoreManager.resetScores();
      this.scoreManager.setEnabled(this.settingsManager.get("scoringEnabled"));
      this.scoreManager.setPlayers(this.settingsManager.get("players"));
      this.gameEngine = new GameEngine(sessionData.parsedGame);
      this._renderCurrentGameView({ resetCursor: true });
      if (roundBadge) roundBadge.hidden = false;
      this._renderScoreboard();
    } else {
      this.gameEngine = null;
      if (roundBadge) roundBadge.hidden = true;
      if (scoreboard) scoreboard.hidden = true;
      const tokenized = this.renderer.renderPlainScript(sessionData.content);
      this.tracker.loadTokens(tokenized.tokens, { startCursor: -1 });
      this._updateProgressBar(-1, tokenized.tokens.length);
    }

    this.router.go("player");
    this.controls.activate();
    this.scroller.recalculateLayout(true);
    this.scroller.scrollToToken(0, { immediate: true });

    if (this.settingsManager.get("preferFullscreen")) {
      this.controls.toggleFullscreen();
    }

    // Decide whether to request voice tracking or start in manual mode
    const wantsVoice = this.settingsManager.get("voiceTrackingEnabled");
    if (!wantsVoice) {
      this._enterManualMode(false);
      return;
    }

    if (this.usingSimulatedEngine) {
      this._startListeningPlayback();
      return;
    }

    if (!this.webSpeechEngine.isSupported()) {
      this._enterManualMode(false);
      this._showErrorBanner("הדפדפן אינו תומך בזיהוי דיבור מובנה. הופעל מצב ידני — ניתן לנווט בלחיצה על מילים, חצים או גלילה קבועה.");
      return;
    }

    // Show mandatory Hebrew privacy notice before first microphone access
    if (!this.settingsManager.get("micConsentShown")) {
      const acceptedMic = await this._showPrivacyConsentModal();
      this.settingsManager.update({ micConsentShown: true });
      if (!acceptedMic) {
        this._enterManualMode(false);
        return;
      }
    }

    this._startListeningPlayback();
  }

  _startListeningPlayback() {
    this.isPlaying = true;
    this.manualAutoScrollMode = false;
    this.scroller.setManualAutoScroll(false);
    this.recognition.start();
    this._updatePlayControlsUi();
    this._updateStatusHud();
  }

  _enterManualMode(startAutoScroll = false) {
    this.recognition.stop();
    this.isPlaying = startAutoScroll;
    this.manualAutoScrollMode = startAutoScroll;
    this.tracker.setState(TRACKER_STATES.MANUAL);
    this.scroller.setManualAutoScroll(startAutoScroll);
    this._updatePlayControlsUi();
    this._updateStatusHud();
  }

  togglePlayPause() {
    if (!this.activeSession) return;

    if (this.manualAutoScrollMode) {
      this.isPlaying = !this.isPlaying;
      this.scroller.setManualAutoScroll(this.isPlaying);
      this._updatePlayControlsUi();
      this._updateStatusHud();
      return;
    }

    if (this.isPlaying) {
      this.isPlaying = false;
      this.recognition.pause();
      this.scroller.setManualAutoScroll(false);
    } else {
      if (this.settingsManager.get("voiceTrackingEnabled") && (this.usingSimulatedEngine || this.webSpeechEngine.isSupported())) {
        this._startListeningPlayback();
      } else {
        this._enterManualMode(true);
      }
    }
    this._updatePlayControlsUi();
    this._updateStatusHud();
  }

  async toggleMicrophone() {
    if (!this.activeSession) return;

    if (this.recognition.desiredListening) {
      this.isPlaying = false;
      this.recognition.stop();
      this.tracker.setState(TRACKER_STATES.PAUSED);
      this._updatePlayControlsUi();
      this._updateStatusHud();
      return;
    }

    if (!this.usingSimulatedEngine && !this.webSpeechEngine.isSupported()) {
      this._showErrorBanner("הדפדפן אינו תומך בזיהוי דיבור מובנה. ניתן להמשיך במצב ידני.");
      return;
    }

    if (!this.usingSimulatedEngine && !this.settingsManager.get("micConsentShown")) {
      const acceptedMic = await this._showPrivacyConsentModal();
      this.settingsManager.update({ micConsentShown: true });
      if (!acceptedMic) {
        this._enterManualMode(false);
        return;
      }
    }

    this._hideErrorBanner();
    this._startListeningPlayback();
  }

  toggleManualAutoScroll() {
    if (!this.activeSession) return;
    if (this.manualAutoScrollMode) {
      this.manualAutoScrollMode = false;
      this.isPlaying = false;
      this.scroller.setManualAutoScroll(false);
      this.tracker.setState(TRACKER_STATES.PAUSED);
    } else {
      this._enterManualMode(true);
    }
    this._updatePlayControlsUi();
    this._updateStatusHud();
  }

  _switchToSimulatedSpeech() {
    if (!this.usingSimulatedEngine) {
      this.usingSimulatedEngine = true;
      this.recognition.setEngine(this.simulatedEngine);
    }
    if (!this.recognition.desiredListening) {
      this._startListeningPlayback();
    }
    this.debugPanel?.refresh();
  }

  _handleManualTokenSelect(tokenIndex) {
    this.tracker.setManualCursor(tokenIndex);
    this.recognition.resetTranscriptContext();
    this.scroller.scrollToToken(tokenIndex, { immediate: false });
  }

  stepTokens(delta) {
    const current = Math.max(0, this.tracker.confirmedCursor);
    const next = Math.max(0, Math.min(this.tracker.maxAllowedTokenIndex, current + delta));
    this._handleManualTokenSelect(next);
  }

  jumpSentence(direction) {
    const current = Math.max(0, this.tracker.confirmedCursor);
    const target =
      direction > 0
        ? this.renderer.getNextSentenceToken(current)
        : this.renderer.getPrevSentenceToken(current);
    this._handleManualTokenSelect(target);
  }

  jumpParagraph(direction) {
    const current = Math.max(0, this.tracker.confirmedCursor);
    const target =
      direction > 0
        ? this.renderer.getNextParagraphToken(current)
        : this.renderer.getPrevParagraphToken(current);
    this._handleManualTokenSelect(target);
  }

  restartReading() {
    this.recognition.resetTranscriptContext();
    this.tracker.setManualCursor(-1);
    this.scroller.scrollToToken(0, { immediate: true });
    showToast("חזרה לתחילת הטקסט.", "info");
  }

  adjustFontSize(delta) {
    const current = this.settingsManager.get("fontSize");
    const next = Math.max(22, Math.min(84, current + delta));
    if (next === current) return;
    this.settingsManager.update({ fontSize: next });
    // Recalculate token positions while preserving active reading position
    requestAnimationFrame(() => this.scroller.recalculateLayout(true));
  }

  exitSession() {
    this.isPlaying = false;
    this.manualAutoScrollMode = false;
    this.recognition.stop();
    this.scroller.stop();
    this.gameTimer.pause();
    this.controls.deactivate();
    this.controls.exitFullscreen();
    this.tracker.setState(TRACKER_STATES.IDLE);
    this.activeSession = null;
    this.router.go("home");
  }

  // ========================
  // GAME MODE WIRING
  // ========================

  _renderCurrentGameView({ resetCursor = false, scrollToQuestion = false, scrollToContinuation = false } = {}) {
    if (!this.gameEngine) return;
    const viewState = this.gameEngine.getViewState();
    const scoreSnap = this.scoreManager.getSnapshot();

    // Configure timer if we just landed on a new active question
    const activeQ = viewState.visibleItems.find((it) => it.type === "question" && it.isActiveGate);
    if (activeQ && activeQ.id !== this._lastTimerQuestionId) {
      this._lastTimerQuestionId = activeQ.id;
      this.gameTimer.configure(activeQ.timerSeconds, {
        soundEnabled: this.settingsManager.get("timerSoundEnabled")
      });
    } else if (!activeQ) {
      this._lastTimerQuestionId = null;
      this.gameTimer.pause();
    }

    const roundBadge = document.getElementById("tp-round-badge");
    if (roundBadge) {
      if (viewState.phase === GAME_PHASES.GAME_COMPLETE) {
        roundBadge.textContent = "סיום המשחק";
      } else {
        roundBadge.textContent = `סיבוב ${viewState.roundIndex + 1} מתוך ${viewState.totalRounds}`;
      }
    }

    const prevConfirmed = this.tracker.confirmedCursor;
    const prevTokenCount = this.renderer.tokens.length;

    const callbacks = {
      onContinuePause: () => {
        this.gameEngine.continueFromPause();
        this.recognition.resetTranscriptContext();
        this._renderCurrentGameView({ resetCursor: false, scrollToContinuation: true });
      },
      onRevealHint: () => {
        this.gameEngine.revealHint();
        this._renderCurrentGameView({ resetCursor: false, scrollToQuestion: true });
      },
      onRevealAnswer: () => {
        this.gameTimer.pause();
        this.gameEngine.revealAnswer();
        this._renderCurrentGameView({ resetCursor: false, scrollToQuestion: true });
      },
      onContinueAfterAnswer: () => {
        this.gameTimer.pause();
        this.gameEngine.continueAfterAnswer();
        this.recognition.resetTranscriptContext();
        this._renderCurrentGameView({ resetCursor: false, scrollToContinuation: true });
      },
      onNextRound: () => {
        this.gameTimer.pause();
        this.gameEngine.nextRound();
        this.recognition.resetTranscriptContext();
        this._renderCurrentGameView({ resetCursor: true });
        this.scroller.scrollToToken(0, { immediate: true });
      },
      onReturnToQuestion: () => {
        const qId = this.gameEngine.returnToQuestion();
        if (qId) {
          const qNode = document.getElementById(`question-${qId}`);
          this.scroller.scrollToElement(qNode);
        }
      },
      onFinishGame: () => {
        this.gameTimer.pause();
        this.recognition.stop();
        this.gameEngine.finishGame();
        this._renderCurrentGameView({ resetCursor: true });
        this.viewportEl.scrollTop = 0;
      },
      onReplayGame: () => {
        this.scoreManager.resetScores();
        this.gameEngine.restartGame();
        this.recognition.resetTranscriptContext();
        this._renderCurrentGameView({ resetCursor: true });
        this.scroller.scrollToToken(0, { immediate: true });
      },
      onExit: () => this.exitSession(),
      onTimerStart: (secs) => {
        if (this.gameTimer.remainingSeconds === 0 || this.gameTimer.durationSeconds !== secs) {
          this.gameTimer.configure(secs, { soundEnabled: this.settingsManager.get("timerSoundEnabled") });
        }
        this.gameTimer.start();
        this._renderCurrentGameView({ resetCursor: false });
      },
      onTimerPause: () => {
        this.gameTimer.pause();
        this._renderCurrentGameView({ resetCursor: false });
      },
      onTimerReset: (secs) => {
        this.gameTimer.configure(secs, { soundEnabled: this.settingsManager.get("timerSoundEnabled") });
        this._renderCurrentGameView({ resetCursor: false });
      },
      onAwardPoints: (playerId, pts, qId) => {
        this.scoreManager.addPoints(playerId, pts, qId);
        const p = this.scoreManager.players.find((pl) => pl.id === playerId);
        if (p) showToast(`+${pts} נק׳ ל-${p.name}`, "success", 2000);
        this._renderCurrentGameView({ resetCursor: false });
      },
      onUndoScore: () => {
        const undone = this.scoreManager.undo();
        if (undone) showToast("הניקוד האחרון בוטל.", "info", 2000);
        this._renderCurrentGameView({ resetCursor: false });
      }
    };

    const rendered = this.renderer.renderGameView(
      viewState,
      callbacks,
      scoreSnap,
      this.gameTimer.getState()
    );

    // Load ONLY visible unlocked tokens into ReadingTracker so speech can NEVER cross a locked question!
    const nextCursor = resetCursor
      ? -1
      : Math.min(prevConfirmed, rendered.maxAllowedTokenIndex);

    this.tracker.loadTokens(rendered.tokens, {
      startCursor: nextCursor,
      maxAllowedTokenIndex: rendered.maxAllowedTokenIndex
    });

    if (this.isPlaying && this.recognition.desiredListening) {
      this.tracker.setState(TRACKER_STATES.LISTENING);
    } else if (this.manualAutoScrollMode) {
      this.tracker.setState(TRACKER_STATES.MANUAL);
    }

    this.renderer.updateHighlight(this.tracker.confirmedCursor, this.tracker.provisionalCursor);
    this._updateProgressBar(this.tracker.confirmedCursor, rendered.tokens.length);

    if (scrollToQuestion && viewState.activeQuestionId) {
      const qEl = document.getElementById(`question-${viewState.activeQuestionId}`);
      requestAnimationFrame(() => this.scroller.scrollToElement(qEl));
    } else if (scrollToContinuation && rendered.tokens.length > prevTokenCount) {
      // Advance gently to the first newly unlocked continuation token
      const firstNewIdx = prevTokenCount;
      this.tracker.setManualCursor(firstNewIdx - 1);
      requestAnimationFrame(() => this.scroller.scrollToToken(firstNewIdx, { immediate: false }));
    }
  }

  _updateLiveTimerDom(timerState) {
    if (!this._lastTimerQuestionId) return;
    const displayEl = this.stageEl.querySelector(`[data-timer-display="${this._lastTimerQuestionId}"]`);
    if (displayEl) {
      displayEl.textContent = timerState.formatted;
      displayEl.classList.toggle("is-urgent", timerState.urgent);
      displayEl.classList.toggle("is-finished", timerState.finished);
    }
    if (timerState.finished) {
      this._renderCurrentGameView({ resetCursor: false });
    }
  }

  _renderScoreboard() {
    const board = document.getElementById("tp-scoreboard");
    if (!board) return;
    const snap = this.scoreManager.getSnapshot();
    if (!snap.enabled || this.activeSession?.mode !== "game") {
      board.hidden = true;
      return;
    }
    board.hidden = false;
    clearElement(board);
    for (const p of snap.players) {
      board.appendChild(
        el("div", { className: "score-chip" }, [
          el("span", { className: "player-color-dot", style: `background:${p.color}; width:10px; height:10px;` }),
          el("span", { textContent: p.name }),
          el("span", { className: "score-chip-val", textContent: String(p.score) })
        ])
      );
    }
  }

  // ========================
  // HUD & STATUS
  // ========================

  _updateStatusHud() {
    const pill = document.getElementById("tp-status-pill");
    const textEl = document.getElementById("tp-status-text");
    if (!pill || !textEl) return;

    const recStatus = this.recognition.status;
    const trState = this.tracker.state;

    let label = "בהשהיה";
    let key = "paused";

    if (this.manualAutoScrollMode || trState === TRACKER_STATES.MANUAL) {
      label = "מצב ידני";
      key = "manual";
    } else if (recStatus === RECOGNITION_STATUS.RECONNECTING) {
      label = "מנסה להתחבר מחדש";
      key = "reconnecting";
    } else if (recStatus === RECOGNITION_STATUS.ERROR || recStatus === RECOGNITION_STATUS.UNSUPPORTED) {
      label = "מצב ידני";
      key = "manual";
    } else if (!this.recognition.desiredListening) {
      label = this.isPlaying ? "בהשהיה" : "המיקרופון כבוי";
      key = this.isPlaying ? "paused" : "mic-off";
    } else if (trState === TRACKER_STATES.READING) {
      label = "מקריאים";
      key = "reading";
    } else if (
      trState === TRACKER_STATES.DISCUSSION ||
      trState === TRACKER_STATES.SILENCE ||
      trState === TRACKER_STATES.RECOVERING
    ) {
      label = "ממתין להמשך הקריאה";
      key = "waiting";
    } else if (trState === TRACKER_STATES.PAUSED) {
      label = "בהשהיה";
      key = "paused";
    } else {
      label = "מאזין";
      key = "listening";
    }

    pill.dataset.status = key;
    textEl.textContent = label;
    this._updatePlayControlsUi();
    this.debugPanel?.refresh();
  }

  _updatePlayControlsUi() {
    const playIcon = document.getElementById("ctrl-play-icon");
    const playLabel = document.getElementById("ctrl-play-label");
    const micBtn = document.getElementById("ctrl-mic");
    const micIcon = document.getElementById("ctrl-mic-icon");
    const autoBtn = document.getElementById("ctrl-autoscroll");
    const speedWrap = document.getElementById("ctrl-speed-wrap");

    if (playIcon && playLabel) {
      clearElement(playIcon);
      playIcon.appendChild(createIcon(this.isPlaying ? "pause" : "play", 18));
      playLabel.textContent = this.isPlaying ? "השהיה" : "הפעלה";
    }

    const micLive = this.recognition.desiredListening;
    if (micBtn && micIcon) {
      micBtn.classList.toggle("is-mic-live", micLive);
      clearElement(micIcon);
      micIcon.appendChild(createIcon(micLive ? "mic" : "micOff", 18));
    }

    if (autoBtn) {
      autoBtn.classList.toggle("is-active", this.manualAutoScrollMode);
    }
    if (speedWrap) {
      speedWrap.hidden = !this.manualAutoScrollMode;
    }
  }

  _updateProgressBar(confirmedCursor, totalTokens) {
    const fill = document.getElementById("tp-progress-fill");
    if (!fill) return;
    if (!totalTokens || totalTokens <= 0) {
      fill.style.width = "0%";
      return;
    }
    const pct = Math.max(0, Math.min(100, ((confirmedCursor + 1) / totalTokens) * 100));
    fill.style.width = `${pct.toFixed(1)}%`;
  }

  _handleSpeechError(err) {
    if (!err || !err.message) return;
    this._showErrorBanner(err.message);
    if (err.fatal) {
      this.isPlaying = false;
      this._updatePlayControlsUi();
    }
    this._updateStatusHud();
  }

  _showErrorBanner(msg) {
    const banner = document.getElementById("tp-error-banner");
    const text = document.getElementById("tp-error-text");
    if (!banner || !text) return;
    text.textContent = msg;
    banner.hidden = false;
  }

  _hideErrorBanner() {
    const banner = document.getElementById("tp-error-banner");
    if (banner) banner.hidden = true;
  }

  // ========================
  // MODALS: PRIVACY, SETTINGS, SYNTAX GUIDE
  // ========================

  _closeActiveModals() {
    document.querySelectorAll(".modal-backdrop").forEach((m) => m.remove());
  }

  _showPrivacyConsentModal() {
    return new Promise((resolve) => {
      const backdrop = el("div", { className: "modal-backdrop", role: "dialog", "aria-modal": "true", "aria-label": "הסבר גישה למיקרופון" });
      const close = (useMic) => {
        backdrop.remove();
        resolve(useMic);
      };

      const panel = el("div", { className: "modal-panel" }, [
        el("div", { className: "modal-header" }, [
          el("h2", { className: "modal-title", textContent: "גישה למיקרופון ופרטיות" }),
          el("button", { className: "btn btn-ghost btn-icon", "aria-label": "סגירה", onClick: () => close(false) }, createIcon("close"))
        ]),
        el("div", { className: "modal-body" }, [
          el("p", {
            style: "margin:0 0 14px; font-size:1.05rem; line-height:1.65;",
            textContent: "כדי לעקוב אחרי הקריאה, האפליקציה זקוקה לגישה למיקרופון. בהתאם לדפדפן שלכם, זיהוי הדיבור עשוי להתבצע באמצעות שירות חיצוני."
          }),
          el("p", {
            style: "margin:0; font-size:0.88rem; color: var(--text-secondary); line-height:1.6;",
            textContent: "חורים אינה מקליטה אודיו, אינה שומרת תמלולים ואינה שולחת את התסריטים שלכם לשום שרת. תמלולי הדיבור נשארים בזיכרון זמני בלבד ונמחקים בסיום ההקראה."
          })
        ]),
        el("div", { className: "modal-footer" }, [
          el("button", {
            className: "btn btn-secondary",
            textContent: "המשך במצב ידני",
            onClick: () => close(false)
          }),
          el("button", {
            className: "btn btn-primary",
            textContent: "הפעלת מיקרופון",
            onClick: () => close(true)
          })
        ])
      ]);

      backdrop.appendChild(panel);
      document.body.appendChild(backdrop);
    });
  }

  openSyntaxGuideModal() {
    this._closeActiveModals();
    const backdrop = el("div", {
      className: "modal-backdrop",
      role: "dialog",
      "aria-modal": "true",
      "aria-label": "מדריך פורמט משחק",
      onClick: (e) => { if (e.target === backdrop) backdrop.remove(); }
    });

    const rows = [
      ["# כותרת סיבוב", "מתחיל סיבוב חדש עם כותרת שמוצגת בראש המסך."],
      ["[QUESTION]", "מסמן את תחילת השאלה. הקריאה הקולית ננעלת בגבול השאלה."],
      ["[HINT]", "מוסיף רמז מוסתר (ניתן להוסיף מספר רמזים לאותה שאלה)."],
      ["[ANSWER]", "מגדיר את התשובה — מוסתרת לחלוטין עד ללחיצה על \"חשיפת תשובה\"."],
      ["[CONTINUE]", "טקסט המשך/הסבר שנחשף ונקרא רק לאחר חשיפת התשובה ולחיצה על \"המשך הקראה\"."],
      ["[TIMER:30]", "מגדיר טיימר ספירה לאחור בשניות לשאלה (5–600)."],
      ["[POINTS:2]", "קובע כמה נקודות שווה השאלה (1–100)."],
      ["[PLAYER:1]", "מסמן תור של משתתף או קבוצה מסוימת (1–8)."],
      ["[PAUSE]", "עוצר את ההקראה בנקודת ביניים עד ללחיצה ידנית על המשך."],
      ["[IMAGE:url]", "מציג תמונה מנתיב יחסי בטוח או כתובת https://."],
      ["[NEXT]", "מסמן סיום סיבוב ומעבר לסיבוב הבא."]
    ];

    const table = el("table", { className: "syntax-table" }, [
      el("thead", {}, [
        el("tr", {}, [
          el("th", { textContent: "פקודה (בשורה נפרדת)" }),
          el("th", { textContent: "תיאור" })
        ])
      ]),
      el("tbody", {}, rows.map(([cmd, desc]) =>
        el("tr", {}, [
          el("td", {}, el("span", { className: "syntax-code", textContent: cmd })),
          el("td", { textContent: desc })
        ])
      ))
    ]);

    backdrop.appendChild(
      el("div", { className: "modal-panel modal-panel-wide" }, [
        el("div", { className: "modal-header" }, [
          el("h2", { className: "modal-title", textContent: "מדריך פורמט תסריט למשחק" }),
          el("button", { className: "btn btn-ghost btn-icon", "aria-label": "סגירה", onClick: () => backdrop.remove() }, createIcon("close"))
        ]),
        el("div", { className: "modal-body" }, [
          el("p", {
            style: "margin:0 0 14px; color: var(--text-secondary);",
            textContent: "כתבו כל פקודה בשורה משלה. טקסט רגיל מוצג בטלפרומפטר הקולי, וכל תוכן מתחת ל-[ANSWER] ו-[CONTINUE] נשמר מוסתר עד לחשיפה יזומה."
          }),
          table
        ]),
        el("div", { className: "modal-footer" }, [
          el("button", { className: "btn btn-primary", textContent: "הבנתי", onClick: () => backdrop.remove() })
        ])
      ])
    );

    document.body.appendChild(backdrop);
  }

  openSettingsModal(focusSection = null) {
    this._closeActiveModals();
    const s = this.settingsManager.getAll();

    const backdrop = el("div", {
      className: "modal-backdrop",
      role: "dialog",
      "aria-modal": "true",
      "aria-label": "הגדרות",
      onClick: (e) => { if (e.target === backdrop) backdrop.remove(); }
    });

    const makeRangeRow = (label, hint, key, min, max, step, suffix = "", transform = (v) => v) => {
      const valSpan = el("span", { className: "range-value", textContent: `${transform(s[key])}${suffix}` });
      const input = el("input", {
        type: "range",
        className: "input-range",
        min,
        max,
        step,
        value: s[key],
        onInput: () => {
          const num = Number(input.value);
          valSpan.textContent = `${transform(num)}${suffix}`;
          this.settingsManager.update({ [key]: num });
        }
      });
      return el("div", { className: "form-row" }, [
        el("div", { className: "form-label" }, [
          el("span", { textContent: label }),
          hint ? el("span", { className: "form-hint", textContent: hint }) : null
        ]),
        el("div", { className: "form-control" }, [input, valSpan])
      ]);
    };

    const makeToggleRow = (label, hint, key) => {
      const cb = el("input", {
        type: "checkbox",
        checked: Boolean(s[key]),
        onChange: () => this.settingsManager.update({ [key]: cb.checked })
      });
      return el("div", { className: "form-row" }, [
        el("div", { className: "form-label" }, [
          el("span", { textContent: label }),
          hint ? el("span", { className: "form-hint", textContent: hint }) : null
        ]),
        el("div", { className: "form-control" }, [
          el("label", { className: "toggle" }, [cb, el("span", { className: "toggle-track" })])
        ])
      ]);
    };

    // Highlight color swatches
    const swatchBtns = HIGHLIGHT_SWATCHES.map((sw) => {
      const btn = el("button", {
        type: "button",
        className: `swatch ${s.highlightColor === sw.color ? "is-active" : ""}`,
        style: `background:${sw.color};`,
        title: sw.label,
        "aria-label": `צבע הדגשה ${sw.label}`,
        onClick: () => {
          swatchBtns.forEach((b) => b.classList.remove("is-active"));
          btn.classList.add("is-active");
          this.settingsManager.update({ highlightColor: sw.color });
        }
      });
      return btn;
    });

    // Voice sensitivity segmented buttons
    const sensOptions = [
      { id: "conservative", label: "שמרני" },
      { id: "balanced", label: "מאוזן" },
      { id: "responsive", label: "מגיב מהר" }
    ];
    const sensBtns = sensOptions.map((opt) => {
      const btn = el("button", {
        type: "button",
        className: `segmented-btn ${s.voiceSensitivity === opt.id ? "is-active" : ""}`,
        textContent: opt.label,
        onClick: () => {
          sensBtns.forEach((b) => b.classList.remove("is-active"));
          btn.classList.add("is-active");
          this.settingsManager.update({ voiceSensitivity: opt.id });
        }
      });
      return btn;
    });

    // Players list editor (2-8 participants)
    const playersListWrap = el("div", { className: "players-list" });
    const renderPlayersEditor = () => {
      clearElement(playersListWrap);
      const players = this.settingsManager.get("players");
      players.forEach((player, idx) => {
        const nameInput = el("input", {
          type: "text",
          className: "input-text",
          value: player.name,
          style: "flex:1;",
          "aria-label": `שם משתתף ${idx + 1}`,
          onInput: () => {
            const updated = this.settingsManager.get("players").map((p, i) =>
              i === idx ? { ...p, name: nameInput.value } : p
            );
            this.settingsManager.update({ players: updated });
          }
        });
        const removeBtn = players.length > 2
          ? el("button", {
              type: "button",
              className: "btn btn-ghost btn-icon",
              "aria-label": `הסרת ${player.name}`,
              onClick: () => {
                const updated = this.settingsManager.get("players").filter((_, i) => i !== idx);
                this.settingsManager.update({ players: updated });
                renderPlayersEditor();
              }
            }, createIcon("trash", 16))
          : null;

        playersListWrap.appendChild(
          el("div", { className: "player-edit-row" }, [
            el("span", { className: "player-color-dot", style: `background:${player.color};` }),
            nameInput,
            removeBtn
          ])
        );
      });

      if (players.length < 8) {
        playersListWrap.appendChild(
          el("button", {
            type: "button",
            className: "btn btn-secondary btn-sm",
            style: "align-self: flex-start; margin-top: 4px;",
            onClick: () => {
              const current = this.settingsManager.get("players");
              const nextIdx = current.length;
              const updated = [
                ...current,
                {
                  id: `p${Date.now()}`,
                  name: `קבוצה ${nextIdx + 1}`,
                  color: PLAYER_COLORS[nextIdx % PLAYER_COLORS.length]
                }
              ];
              this.settingsManager.update({ players: updated });
              renderPlayersEditor();
            }
          }, [createIcon("plus", 16), "הוספת משתתף / קבוצה"])
        );
      }
    };
    renderPlayersEditor();

    const gameSection = el("section", { className: "form-section", id: "settings-section-game" }, [
      el("h3", { className: "form-section-title", textContent: "הגדרות משחק וניקוד" }),
      makeToggleRow("הפעלת ניקוד במשחק", "מציג לוח ניקוד קומפקטי ואפשרות חלוקת נקודות", "scoringEnabled"),
      makeRangeRow("משך טיימר ברירת מחדל", "בשניות כאשר לא צוין [TIMER] בשאלה", "defaultTimerDuration", 10, 120, 5, " שנ׳"),
      makeToggleRow("צליל בסיום הטיימר", "צליל עדין בסיום הספירה לאחור", "timerSoundEnabled"),
      el("div", { style: "padding-top:10px;" }, [
        el("span", { className: "form-label", textContent: "משתתפים או קבוצות (2–8)" }),
        playersListWrap
      ])
    ]);

    const bodyEl = el("div", { className: "modal-body" }, [
      el("section", { className: "form-section" }, [
        el("h3", { className: "form-section-title", textContent: "הגדרות קריאה" }),
        makeRangeRow("גודל גופן", "ניתנת לשינוי מהיר גם בעזרת + ו--", "fontSize", 24, 78, 2, "px"),
        makeRangeRow("גובה שורה", "ריווח אנכי בין השורות", "lineHeight", 1.25, 2.0, 0.05, "", (v) => v.toFixed(2)),
        makeRangeRow("רוחב הטקסט", "רוחב מרבי של עמודת הקריאה", "textWidth", 560, 1240, 40, "px"),
        makeRangeRow("גובה שורת הקריאה", "אחוז מגובה המסך (מומלץ 35%)", "readingPosition", 20, 55, 5, "%"),
        el("div", { className: "form-row" }, [
          el("div", { className: "form-label" }, [el("span", { textContent: "צבע הדגשה" })]),
          el("div", { className: "form-control swatch-group" }, swatchBtns)
        ]),
        makeRangeRow("שקיפות טקסט שכבר נקרא", "עמעום עדין לשמירה על פוקוס", "readOpacity", 0.2, 0.75, 0.05, "%", (v) => Math.round(v * 100)),
        makeRangeRow("עוצמת גלילה חלקה", "מהירות התאמת המיקום הוויזואלי", "smoothScrollIntensity", 0.06, 0.3, 0.02, "", (v) => Math.round(v * 100)),
        makeRangeRow("מהירות גלילה ידנית קבועה", "פיקסלים לשנייה במצב גלילה קבועה", "manualScrollSpeed", 15, 150, 5, "")
      ]),

      el("section", { className: "form-section" }, [
        el("h3", { className: "form-section-title", textContent: "הגדרות זיהוי דיבור" }),
        makeToggleRow("מעקב קריאה קולי", "מאזין למיקרופון ומזהה את מיקום הקריאה", "voiceTrackingEnabled"),
        el("div", { className: "form-row" }, [
          el("div", { className: "form-label" }, [
            el("span", { textContent: "רגישות מעקב קולי" }),
            el("span", { className: "form-hint", textContent: "שמרני מונע קפיצות בדיון; מאוזן מומלץ לרוב הקבוצות" })
          ]),
          el("div", { className: "form-control segmented" }, sensBtns)
        ]),
        makeToggleRow("אתחול מחדש אוטומטי של הזיהוי", "מתחבר מחדש אוטומטית אם הדפדפן הפסיק את ההאזנה", "autoRestartRecognition")
      ]),

      el("section", { className: "form-section" }, [
        el("h3", { className: "form-section-title", textContent: "הגדרות תצוגה" }),
        makeToggleRow("כניסה למסך מלא בהפעלה", "מבקש מסך מלא אוטומטית עם התחלת הקריאה", "preferFullscreen"),
        makeToggleRow("הצגת פס התקדמות", "פס התקדמות עדין בראש המסך", "showProgressBar"),
        makeToggleRow("הסתרה אוטומטית של פס הפקדים", "מעמעם את הפקדים בזמן הקריאה וחושף בתנועה", "autoHideControls"),
        makeToggleRow("מניעת כיבוי מסך (Wake Lock)", "שומר על המסך דלוק בזמן הקריאה כשנתמך", "keepScreenAwake"),
        makeToggleRow("הפחתת תנועה ואנימציות", "גלילה ישירה ומינימום תנועה", "reducedMotion")
      ]),

      gameSection
    ]);

    backdrop.appendChild(
      el("div", { className: "modal-panel modal-panel-wide" }, [
        el("div", { className: "modal-header" }, [
          el("h2", { className: "modal-title", textContent: "הגדרות" }),
          el("button", { className: "btn btn-ghost btn-icon", "aria-label": "סגירה", onClick: () => backdrop.remove() }, createIcon("close"))
        ]),
        bodyEl,
        el("div", { className: "modal-footer" }, [
          el("button", {
            className: "btn btn-ghost",
            style: "margin-left: auto;",
            textContent: "איפוס לברירת מחדל",
            onClick: () => {
              this.settingsManager.reset();
              backdrop.remove();
              showToast("ההגדרות אופסו לברירת המחדל.", "info");
              this.openSettingsModal();
            }
          }),
          el("button", {
            className: "btn btn-primary",
            textContent: "סיום",
            onClick: () => backdrop.remove()
          })
        ])
      ])
    );

    document.body.appendChild(backdrop);

    if (focusSection === "game") {
      requestAnimationFrame(() => gameSection.scrollIntoView({ behavior: "smooth" }));
    }
  }
}

// Boot application
window.addEventListener("DOMContentLoaded", () => {
  new HorimApp();
});
