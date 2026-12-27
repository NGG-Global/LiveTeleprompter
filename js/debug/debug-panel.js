/**
 * Developer Debug & Simulation Panel (enabled only when ?debug=1).
 * Exercises the exact production ReadingTracker & RecognitionController via SimulatedSpeechEngine.
 */

import { el, clearElement } from "../utils/dom.js";
import { DEBUG_SCENARIOS } from "./scenarios.js";

export class DebugPanel {
  constructor({ tracker, recognitionController, simulatedEngine, onEnableSimulation, onResetTracker }) {
    this.tracker = tracker;
    this.recognitionController = recognitionController;
    this.simulatedEngine = simulatedEngine;
    this.onEnableSimulation = onEnableSimulation;
    this.onResetTracker = onResetTracker;

    this.visible = false;
    this.fab = null;
    this.panel = null;
    this.logLines = [];
    this.fields = {};

    this._buildDom();
    this.tracker.subscribe(() => this.refresh());
  }

  _buildDom() {
    this.fab = el("button", {
      className: "debug-toggle-fab",
      textContent: "פאנל מפתחים (דיבאג)",
      onClick: () => this.toggle()
    });

    this.transcriptInput = el("input", {
      type: "text",
      className: "input-text",
      placeholder: "הקלידו תמלול עברי לסימולציה...",
      style: "width:100%; font-size:0.84rem;"
    });

    this.scenarioSelect = el("select", { className: "input-select", style: "width:100%; font-size:0.82rem;" },
      DEBUG_SCENARIOS.map((sc) => el("option", { value: sc.id, textContent: sc.label }))
    );

    const makeMetric = (key, label) => {
      const valNode = el("span", { className: "debug-metric-value", textContent: "—" });
      this.fields[key] = valNode;
      return el("div", { className: "debug-metric" }, [
        el("span", { className: "debug-metric-label", textContent: label }),
        valNode
      ]);
    };

    this.logContainer = el("div", { className: "debug-log" });

    this.panel = el("aside", { className: "debug-panel", hidden: true, "aria-label": "פאנל מפתחים וסימולציית דיבור" }, [
      el("div", { className: "debug-panel-header" }, [
        el("span", { textContent: "מצב מפתחים וסימולציה (?debug=1)" }),
        el("button", {
          className: "btn btn-ghost btn-sm",
          textContent: "סגירה",
          onClick: () => this.toggle(false)
        })
      ]),
      el("div", { className: "debug-panel-body" }, [
        el("div", { className: "debug-grid" }, [
          makeMetric("trackerState", "מצב מעקב"),
          makeMetric("recognitionState", "מצב זיהוי"),
          makeMetric("cursors", "סמן מאושר / זמני"),
          makeMetric("confidence", "ביטחון התאמה"),
          makeMetric("window", "חלון חיפוש"),
          makeMetric("restarts", "אתחולים מחדש"),
          makeMetric("interimStatus", "סוג תוצאה"),
          makeMetric("decision", "החלטה")
        ]),
        makeMetric("rawTranscript", "תמלול גולמי"),
        makeMetric("normTranscript", "תמלול מנורמל"),
        makeMetric("bestCandidate", "מועמד מוביל"),
        makeMetric("altCandidate", "מועמד חלופי"),
        makeMetric("matchedTokens", "מילים שהותאמו"),
        makeMetric("ignoredTokens", "מילים שהתעלמו מהן"),
        makeMetric("reason", "סיבת קבלה / דחייה"),

        el("div", { className: "debug-controls-box" }, [
          el("strong", { textContent: "סימולציית דיבור ידנית" }),
          this.transcriptInput,
          el("div", { className: "debug-btn-row" }, [
            el("button", {
              className: "btn btn-secondary btn-sm",
              textContent: "שלח ביניים",
              onClick: () => {
                this._ensureSimulatedListening();
                this.simulatedEngine.emitInterim(this.transcriptInput.value);
                this._log(`ביניים: ${this.transcriptInput.value}`);
              }
            }),
            el("button", {
              className: "btn btn-secondary btn-sm",
              textContent: "תקן ביניים",
              onClick: () => {
                this._ensureSimulatedListening();
                this.simulatedEngine.reviseInterim(this.transcriptInput.value);
                this._log(`תיקון ביניים: ${this.transcriptInput.value}`);
              }
            }),
            el("button", {
              className: "btn btn-primary btn-sm",
              textContent: "שלח סופי",
              onClick: () => {
                this._ensureSimulatedListening();
                this.simulatedEngine.emitFinal(this.transcriptInput.value);
                this._log(`סופי: ${this.transcriptInput.value}`);
              }
            })
          ]),
          el("div", { className: "debug-btn-row" }, [
            el("button", {
              className: "btn btn-ghost btn-sm",
              textContent: "דמה שתיקה",
              onClick: () => {
                this.tracker.tick(Date.now() + 10000);
                this._log("סימולציית שתיקה");
                this.refresh();
              }
            }),
            el("button", {
              className: "btn btn-ghost btn-sm",
              textContent: "דמה ניתוק",
              onClick: () => {
                this._ensureSimulatedListening();
                this.simulatedEngine.simulateUnexpectedEnd();
                this._log("סימולציית ניתוק סשן");
              }
            }),
            el("button", {
              className: "btn btn-ghost btn-sm",
              textContent: "דמה שגיאת רשת",
              onClick: () => {
                this._ensureSimulatedListening();
                this.simulatedEngine.simulateError("network");
                this._log("סימולציית שגיאת רשת");
              }
            }),
            el("button", {
              className: "btn btn-danger btn-sm",
              textContent: "דמה דחיית הרשאה",
              onClick: () => {
                this._ensureSimulatedListening();
                this.simulatedEngine.simulatePermissionDenied();
                this._log("סימולציית דחיית הרשאה");
              }
            }),
            el("button", {
              className: "btn btn-secondary btn-sm",
              textContent: "איפוס מעקב",
              onClick: () => {
                this.onResetTracker?.();
                this._log("איפוס מעקב");
                this.refresh();
              }
            })
          ]),
          el("strong", { style: "margin-top:4px;", textContent: "תרחישים דטרמיניסטיים" }),
          this.scenarioSelect,
          el("button", {
            className: "btn btn-primary btn-sm",
            textContent: "הרצת תרחיש נבחר",
            onClick: () => this.runSelectedScenario()
          }),
          this.logContainer
        ])
      ])
    ]);

    document.body.appendChild(this.fab);
    document.body.appendChild(this.panel);
  }

  _ensureSimulatedListening() {
    this.onEnableSimulation?.();
  }

  runSelectedScenario() {
    const id = this.scenarioSelect.value;
    const sc = DEBUG_SCENARIOS.find((s) => s.id === id);
    if (!sc) return;
    this._ensureSimulatedListening();
    this._log(`מתחיל תרחיש: ${sc.label}`);
    this.simulatedEngine.playScenario(
      sc.steps,
      (step) => this._log(`[${step.atMs}ms] ${step.type}: ${step.text || step.code || ""}`),
      () => this._log(`הסתיים תרחיש: ${sc.label}`)
    );
  }

  toggle(force) {
    this.visible = typeof force === "boolean" ? force : !this.visible;
    this.panel.hidden = !this.visible;
    if (this.visible) this.refresh();
  }

  _log(line) {
    this.logLines.unshift(line);
    if (this.logLines.length > 25) this.logLines.length = 25;
    clearElement(this.logContainer);
    for (const l of this.logLines) {
      this.logContainer.appendChild(el("div", { textContent: l }));
    }
  }

  refresh() {
    const snap = this.tracker.getSnapshot();
    const d = snap.debug || {};
    this.fields.trackerState.textContent = snap.state;
    this.fields.recognitionState.textContent = this.recognitionController.status;
    this.fields.cursors.textContent = `${snap.confirmedCursor} / ${snap.provisionalCursor} (מתוך ${snap.totalTokens})`;
    this.fields.confidence.textContent = String(snap.confidence ?? 0);
    this.fields.window.textContent = Array.isArray(d.searchWindow) ? `${d.searchWindow[0]}..${d.searchWindow[1]}` : "—";
    this.fields.restarts.textContent = String(this.recognitionController.restartCount || 0);
    this.fields.interimStatus.textContent = d.rawTranscript ? (d.isFinal ? "סופי (Final)" : "ביניים (Interim)") : "—";
    this.fields.decision.textContent = d.decision || "—";
    this.fields.rawTranscript.textContent = d.rawTranscript || "—";
    this.fields.normTranscript.textContent = d.normalizedTranscript || "—";
    this.fields.bestCandidate.textContent = d.bestCandidate
      ? `טווח ${d.bestCandidate.range} | ${d.bestCandidate.matchedCount} מילים (${d.bestCandidate.informativeCount} מבחינות) | ציון ${d.bestCandidate.adjustedScore}`
      : "אין";
    this.fields.altCandidate.textContent = d.alternativeCandidate
      ? `טווח ${d.alternativeCandidate.range} | ציון ${d.alternativeCandidate.adjustedScore}`
      : "אין";
    this.fields.matchedTokens.textContent =
      d.matchedTokens && d.matchedTokens.length > 0
        ? d.matchedTokens.map((t) => `${t.raw}(${t.tokenIndex})`).join(", ")
        : "—";
    this.fields.ignoredTokens.textContent =
      d.ignoredTokens && d.ignoredTokens.length > 0 ? d.ignoredTokens.join(", ") : "—";
    this.fields.reason.textContent = d.reason || "—";
  }

  destroy() {
    this.fab?.remove();
    this.panel?.remove();
  }
}
