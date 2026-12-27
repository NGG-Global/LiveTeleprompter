/**
 * Teleprompter DOM renderer: renders tokens safely via textContent,
 * performs O(delta) highlight updates, and renders interactive Game blocks
 * without EVER placing concealed answers into the DOM.
 */

import { el, clearElement, createIcon } from "../utils/dom.js";
import { tokenizeText } from "./tokenizer.js";

export class TeleprompterRenderer {
  constructor(stageEl, options = {}) {
    this.stageEl = stageEl;
    this.onTokenClick = options.onTokenClick || null;
    this.tokenElements = [];
    this.tokens = [];
    this.paragraphs = [];
    this.sentences = [];

    this._lastConfirmed = -2;
    this._lastProvisional = -2;
  }

  /**
   * Renders a plain teleprompter script.
   */
  renderPlainScript(text) {
    clearElement(this.stageEl);
    this.tokenElements = [];
    this._lastConfirmed = -2;
    this._lastProvisional = -2;

    const tokenized = tokenizeText(text);
    this.tokens = tokenized.tokens;
    this.paragraphs = tokenized.paragraphs;
    this.sentences = tokenized.sentences;

    const frag = document.createDocumentFragment();
    for (const para of this.paragraphs) {
      frag.appendChild(this._buildParagraphNode(para));
    }
    this.stageEl.appendChild(frag);
    this.updateHighlight(-1, -1);
    return tokenized;
  }

  /**
   * Renders a Game Mode round view state (ONLY visible unlocked items).
   * Unrevealed hints and answers are absent from `viewState` and thus never enter the DOM.
   */
  renderGameView(viewState, gameCallbacks, scoreSnapshot, timerState) {
    clearElement(this.stageEl);
    this.tokenElements = [];
    this.tokens = [];
    this.paragraphs = [];
    this.sentences = [];
    this._lastConfirmed = -2;
    this._lastProvisional = -2;

    if (viewState.phase === "GAME_COMPLETE") {
      this._renderResultsScreen(scoreSnapshot, gameCallbacks);
      return { tokens: [], paragraphs: [], sentences: [], maxAllowedTokenIndex: -1 };
    }

    const frag = document.createDocumentFragment();

    if (viewState.roundTitle) {
      frag.appendChild(
        el("h2", {
          className: "tp-round-heading",
          textContent: viewState.roundTitle
        })
      );
    }

    let tokenOffset = 0;
    let paraOffset = 0;
    let sentOffset = 0;

    for (const item of viewState.visibleItems) {
      if (item.type === "narration") {
        const res = tokenizeText(item.text, {
          startTokenIndex: tokenOffset,
          startParagraphIndex: paraOffset,
          startSentenceIndex: sentOffset
        });
        this.tokens.push(...res.tokens);
        this.paragraphs.push(...res.paragraphs);
        this.sentences.push(...res.sentences);
        tokenOffset = res.nextTokenIndex;
        paraOffset = res.nextParagraphIndex;
        sentOffset = res.nextSentenceIndex;

        for (const para of res.paragraphs) {
          frag.appendChild(this._buildParagraphNode(para));
        }
      } else if (item.type === "image") {
        const figure = el("figure", { className: "tp-image-block" }, [
          el("img", {
            src: item.url,
            alt: "תמונה מלווה לסיבוב",
            loading: "lazy"
          })
        ]);
        frag.appendChild(figure);
      } else if (item.type === "pause") {
        const pauseCard = el("div", { className: "game-pause-card", dataset: { gate: "pause" } }, [
          el("span", { className: "game-pause-label", textContent: "עצירה מתוכננת בהקראה — לחצו להמשך כשמוכנים" }),
          el("button", {
            className: "btn btn-primary",
            textContent: "המשך הקראה",
            onClick: () => gameCallbacks.onContinuePause?.()
          })
        ]);
        frag.appendChild(pauseCard);
      } else if (item.type === "question") {
        frag.appendChild(this._buildQuestionCard(item, gameCallbacks, scoreSnapshot, timerState));
      }
    }

    if (viewState.phase === "ROUND_COMPLETE" || viewState.phase === "CONTINUATION") {
      const footer = el("div", { className: "game-round-footer" }, [
        el("span", {
          style: "font-weight: 700; color: var(--text-secondary);",
          textContent: viewState.hasNextRound
            ? `סיום סיבוב ${viewState.roundIndex + 1} מתוך ${viewState.totalRounds}`
            : "הגעתם לסוף הסיבוב האחרון!"
        }),
        el("div", { style: "display:flex; gap:10px; flex-wrap:wrap;" }, [
          viewState.visibleItems.some((it) => it.type === "question")
            ? el("button", {
                className: "btn btn-secondary",
                textContent: "חזרה לשאלה",
                onClick: () => gameCallbacks.onReturnToQuestion?.()
              })
            : null,
          viewState.hasNextRound
            ? el("button", {
                className: "btn btn-primary",
                textContent: "סיבוב הבא",
                onClick: () => gameCallbacks.onNextRound?.()
              })
            : el("button", {
                className: "btn btn-primary",
                textContent: "סיום המשחק",
                onClick: () => gameCallbacks.onFinishGame?.()
              })
        ])
      ]);
      frag.appendChild(footer);
    }

    this.stageEl.appendChild(frag);
    return {
      tokens: this.tokens,
      paragraphs: this.paragraphs,
      sentences: this.sentences,
      maxAllowedTokenIndex: this.tokens.length - 1
    };
  }

  _buildParagraphNode(para) {
    const pEl = el("p", {
      className: "tp-paragraph",
      dataset: { paragraphIndex: para.index }
    });

    for (const tok of para.tokens) {
      const span = el("span", {
        className: "tp-token is-upcoming",
        textContent: tok.text,
        tabindex: "0",
        role: "button",
        "aria-label": `דלג למילה ${tok.text}`,
        dataset: {
          tokenIndex: tok.index,
          sentenceIndex: tok.sentenceIndex,
          paragraphIndex: tok.paragraphIndex
        },
        onClick: () => this.onTokenClick?.(tok.index),
        onKeydown: (e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            this.onTokenClick?.(tok.index);
          }
        }
      });
      this.tokenElements[tok.index] = span;
      pEl.appendChild(span);

      if (tok.trailingSpace) {
        pEl.appendChild(
          el("span", { className: "tp-space", textContent: tok.trailingSpace })
        );
      }
    }

    return pEl;
  }

  _buildQuestionCard(q, callbacks, scoreSnapshot, timerState) {
    const badges = [
      el("span", { className: "pill pill-accent", textContent: "שאלה" }),
      el("span", { className: "pill", textContent: `${q.points} ${q.points === 1 ? "נקודה" : "נקודות"}` })
    ];

    if (q.targetPlayer) {
      const playerObj = scoreSnapshot?.players?.[q.targetPlayer - 1];
      const playerLabel = playerObj ? `תור: ${playerObj.name}` : `תור משתתף ${q.targetPlayer}`;
      badges.push(el("span", { className: "pill pill-warning", textContent: playerLabel }));
    }

    const children = [
      el("div", { className: "game-gate-header" }, [
        el("div", { className: "game-gate-badges" }, badges),
        q.isActiveGate
          ? el("span", { className: "pill", textContent: "התקדמות קולית נעולה עד להמשך" })
          : el("span", { className: "pill pill-success", textContent: "הושלמה" })
      ]),
      el("h3", { className: "game-question-text", textContent: q.questionText })
    ];

    // Timer widget (shown when question is active gate)
    if (q.isActiveGate && timerState) {
      const displayClass = [
        "game-timer-display",
        timerState.urgent ? "is-urgent" : "",
        timerState.finished ? "is-finished" : ""
      ].filter(Boolean).join(" ");

      children.push(
        el("div", { className: "game-timer-bar", dataset: { timerHost: q.id } }, [
          el("div", { style: "display:flex; align-items:center; gap:10px;" }, [
            createIcon("timer", 20),
            el("span", {
              className: displayClass,
              dataset: { timerDisplay: q.id },
              textContent: timerState.formatted
            }),
            timerState.finished
              ? el("span", { className: "pill pill-error", textContent: "הזמן נגמר!" })
              : null
          ]),
          el("div", { className: "game-timer-actions" }, [
            timerState.running
              ? el("button", {
                  className: "btn btn-secondary btn-sm",
                  textContent: "השהיית טיימר",
                  onClick: () => callbacks.onTimerPause?.()
                })
              : el("button", {
                  className: "btn btn-secondary btn-sm",
                  textContent: timerState.remainingSeconds < timerState.durationSeconds && !timerState.finished
                    ? "המשך טיימר"
                    : "הפעלת טיימר",
                  onClick: () => callbacks.onTimerStart?.(q.timerSeconds)
                }),
            el("button", {
              className: "btn btn-ghost btn-sm",
              textContent: "איפוס",
              onClick: () => callbacks.onTimerReset?.(q.timerSeconds)
            })
          ])
        ])
      );
    }

    // Revealed hints ONLY
    if (q.revealedHints.length > 0) {
      const hintNodes = q.revealedHints.map((hintText, idx) =>
        el("div", { className: "game-hint-box" }, [
          el("span", {
            className: "game-hint-tag",
            textContent: q.totalHints > 1 ? `רמז ${idx + 1} מתוך ${q.totalHints}` : "רמז"
          }),
          el("div", { textContent: hintText })
        ])
      );
      children.push(el("div", { className: "game-hints-list" }, hintNodes));
    }

    // Revealed answer ONLY when q.answerRevealed === true
    if (q.answerRevealed && q.answerText) {
      children.push(
        el("div", { className: "game-answer-box", dataset: { answerBox: q.id } }, [
          el("span", { className: "game-answer-tag", textContent: "תשובה" }),
          el("p", { className: "game-answer-text", textContent: q.answerText })
        ])
      );

      // Optional scoring allocation panel
      if (scoreSnapshot?.enabled && q.isActiveGate) {
        const awardRow = el("div", { className: "game-award-players" },
          scoreSnapshot.players.map((p) =>
            el("button", {
              className: "player-award-chip",
              onClick: () => callbacks.onAwardPoints?.(p.id, q.points, q.id)
            }, [
              el("span", { className: "player-color-dot", style: `background:${p.color}` }),
              el("span", { textContent: p.name }),
              el("span", { className: "award-delta", textContent: `+${q.points}` })
            ])
          )
        );

        children.push(
          el("div", { className: "game-award-panel" }, [
            el("div", { className: "game-award-header" }, [
              el("span", {
                className: "game-award-title",
                textContent: "הענקת נקודות (ניתן לבחור יותר ממשתתף אחד):"
              }),
              scoreSnapshot.canUndo
                ? el("button", {
                    className: "btn btn-ghost btn-sm",
                    onClick: () => callbacks.onUndoScore?.()
                  }, [createIcon("undo", 15), "ביטול ניקוד"])
                : null
            ]),
            awardRow
          ])
        );
      }
    }

    // Action buttons for active question gate
    if (q.isActiveGate) {
      const actions = [];

      if (q.hasMoreHints && !q.answerRevealed) {
        actions.push(
          el("button", {
            className: "btn btn-secondary",
            onClick: () => callbacks.onRevealHint?.()
          }, [createIcon("hint", 18), "רמז"])
        );
      }

      if (!q.answerRevealed) {
        actions.push(
          el("button", {
            className: "btn btn-primary",
            onClick: () => callbacks.onRevealAnswer?.()
          }, [createIcon("eye", 18), "חשיפת תשובה"])
        );
      } else {
        actions.push(
          el("button", {
            className: "btn btn-success",
            onClick: () => callbacks.onContinueAfterAnswer?.()
          }, [
            createIcon("play", 16),
            q.hasContinueText ? "המשך הקראה" : "המשך"
          ])
        );
      }

      children.push(el("div", { className: "game-gate-actions" }, actions));
    }

    return el("section", {
      className: "game-gate-card",
      id: `question-${q.id}`,
      dataset: { questionId: q.id, locked: q.isActiveGate ? "true" : "false" },
      "aria-label": "שאלת טריוויה"
    }, children);
  }

  _renderResultsScreen(scoreSnapshot, callbacks) {
    let subtitle = "כל הכבוד לכל המשתתפים!";
    if (scoreSnapshot?.enabled && scoreSnapshot.standings.length > 0) {
      if (scoreSnapshot.allZero) {
        subtitle = "משחק כיפי — אפשר להתחיל סיבוב נוסף!";
      } else if (scoreSnapshot.isTie) {
        const names = scoreSnapshot.winners.map((w) => w.name).join(" ו-");
        subtitle = `תיקו במקום הראשון: ${names}!`;
      } else {
        subtitle = `המנצח/ת: ${scoreSnapshot.winners[0].name} עם ${scoreSnapshot.winners[0].score} נקודות!`;
      }
    }

    const standingNodes = scoreSnapshot?.enabled
      ? el(
          "div",
          { className: "results-standings" },
          scoreSnapshot.standings.map((row) =>
            el("div", { className: `standing-row ${row.isWinner && !scoreSnapshot.allZero ? "is-winner" : ""}` }, [
              el("div", { className: "standing-left" }, [
                el("span", { className: "standing-rank", textContent: String(row.rank) }),
                el("span", { className: "player-color-dot", style: `background:${row.color}` }),
                el("span", { className: "standing-name", textContent: row.name })
              ]),
              el("span", {
                className: "standing-points",
                textContent: `${row.score} ${row.score === 1 ? "נק׳" : "נק׳"}`
              })
            ])
          )
        )
      : el("p", {
          style: "color: var(--text-secondary); margin: 0;",
          textContent: "סיימתם את כל הסיבובים במשחק."
        });

    const screen = el("section", { className: "results-screen", "aria-label": "תוצאות המשחק" }, [
      el("h2", { className: "results-title", textContent: "סיום המשחק!" }),
      el("p", { className: "results-subtitle", textContent: subtitle }),
      standingNodes,
      el("div", { className: "results-actions" }, [
        el("button", {
          className: "btn btn-primary",
          textContent: "משחק חוזר (איפוס ניקוד)",
          onClick: () => callbacks.onReplayGame?.()
        }),
        el("button", {
          className: "btn btn-secondary",
          textContent: "חזרה לעורך",
          onClick: () => callbacks.onExit?.()
        })
      ])
    ]);

    this.stageEl.appendChild(screen);
  }

  /**
   * Efficiently updates reading state classes without touching unchanged tokens.
   * `confirmedCursor`: last confirmed read token index (-1 before start).
   * `provisionalCursor`: provisional frontier (>= confirmedCursor).
   */
  updateHighlight(confirmedCursor, provisionalCursor = confirmedCursor) {
    const total = this.tokenElements.length;
    if (total === 0) return;

    const c = Math.max(-1, Math.min(total - 1, confirmedCursor));
    const p = Math.max(c, Math.min(total - 1, provisionalCursor));

    // Active word to spotlight: next unread token if before start, or current confirmed token + next word
    const activeIndex = c < 0 ? 0 : c;

    if (this._lastConfirmed === -2) {
      // Initial full pass
      for (let i = 0; i < total; i++) {
        this._applyTokenClass(i, c, p, activeIndex);
      }
    } else {
      // Delta range update
      const minIdx = Math.max(0, Math.min(this._lastConfirmed, this._lastProvisional, c, p, activeIndex) - 2);
      const maxIdx = Math.min(total - 1, Math.max(this._lastConfirmed, this._lastProvisional, c, p, activeIndex) + 2);
      for (let i = minIdx; i <= maxIdx; i++) {
        this._applyTokenClass(i, c, p, activeIndex);
      }
    }

    this._lastConfirmed = c;
    this._lastProvisional = p;
  }

  _applyTokenClass(i, confirmed, provisional, activeIndex) {
    const node = this.tokenElements[i];
    if (!node) return;

    node.classList.remove("is-read", "is-current", "is-provisional", "is-upcoming");

    if (i === activeIndex) {
      node.classList.add("is-current");
    } else if (i < activeIndex) {
      node.classList.add("is-read");
    } else if (i > activeIndex && i <= provisional) {
      node.classList.add("is-provisional");
    } else {
      node.classList.add("is-upcoming");
    }
  }

  getTokenElement(index) {
    if (index < 0) return this.tokenElements[0] || null;
    return this.tokenElements[Math.min(index, this.tokenElements.length - 1)] || null;
  }

  /**
   * Navigation helpers for sentences and paragraphs.
   */
  getNextSentenceToken(currentTokenIndex) {
    if (this.sentences.length === 0) return 0;
    const idx = Math.max(0, currentTokenIndex);
    const currentSentIdx = this.tokens[idx]?.sentenceIndex ?? 0;
    const nextSent = this.sentences.find((s) => s.index > currentSentIdx);
    return nextSent ? nextSent.startTokenIndex : this.tokens.length - 1;
  }

  getPrevSentenceToken(currentTokenIndex) {
    if (this.sentences.length === 0) return 0;
    const idx = Math.max(0, currentTokenIndex);
    const currentSentIdx = this.tokens[idx]?.sentenceIndex ?? 0;
    const currentSent = this.sentences.find((s) => s.index === currentSentIdx);
    if (currentSent && idx > currentSent.startTokenIndex + 1) {
      return currentSent.startTokenIndex;
    }
    const prevSent = [...this.sentences].reverse().find((s) => s.index < currentSentIdx);
    return prevSent ? prevSent.startTokenIndex : 0;
  }

  getNextParagraphToken(currentTokenIndex) {
    if (this.paragraphs.length === 0) return 0;
    const idx = Math.max(0, currentTokenIndex);
    const currentParaIdx = this.tokens[idx]?.paragraphIndex ?? 0;
    const nextPara = this.paragraphs.find((p) => p.index > currentParaIdx);
    return nextPara ? nextPara.startTokenIndex : this.tokens.length - 1;
  }

  getPrevParagraphToken(currentTokenIndex) {
    if (this.paragraphs.length === 0) return 0;
    const idx = Math.max(0, currentTokenIndex);
    const currentParaIdx = this.tokens[idx]?.paragraphIndex ?? 0;
    const currentPara = this.paragraphs.find((p) => p.index === currentParaIdx);
    if (currentPara && idx > currentPara.startTokenIndex + 1) {
      return currentPara.startTokenIndex;
    }
    const prevPara = [...this.paragraphs].reverse().find((p) => p.index < currentParaIdx);
    return prevPara ? prevPara.startTokenIndex : 0;
  }
}
