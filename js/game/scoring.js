/**
 * Optional social trivia scoring manager (2-8 participants/teams).
 * Supports adding/removing points, multiple winners per question, undo stack,
 * tie handling, standings, and replay reset.
 */

import { PLAYER_COLORS } from "../settings.js";

export class ScoreManager {
  constructor(players = []) {
    this.enabled = false;
    this.players = [];
    this.history = []; // Undo stack: { playerId, delta, questionId, timestamp }
    this._listeners = new Set();
    this.setPlayers(players);
  }

  subscribe(fn) {
    this._listeners.add(fn);
    return () => this._listeners.delete(fn);
  }

  _emit() {
    const snap = this.getSnapshot();
    for (const fn of this._listeners) {
      try { fn(snap); } catch { /* ignore */ }
    }
  }

  setEnabled(enabled) {
    this.enabled = Boolean(enabled);
    this._emit();
  }

  setPlayers(playersList) {
    const list = Array.isArray(playersList) && playersList.length >= 2
      ? playersList.slice(0, 8)
      : [
          { id: "p1", name: "קבוצה 1", color: PLAYER_COLORS[0] },
          { id: "p2", name: "קבוצה 2", color: PLAYER_COLORS[1] }
        ];

    const existingScores = new Map(this.players.map((p) => [p.id, p.score]));
    this.players = list.map((p, idx) => ({
      id: p.id || `p${idx + 1}`,
      name: String(p.name || `משתתף ${idx + 1}`).trim() || `משתתף ${idx + 1}`,
      color: p.color || PLAYER_COLORS[idx % PLAYER_COLORS.length],
      score: existingScores.get(p.id) ?? Number(p.score || 0)
    }));
    this._emit();
  }

  addPoints(playerId, delta = 1, questionId = null) {
    const player = this.players.find((p) => p.id === playerId);
    if (!player || !Number.isFinite(delta) || delta === 0) return false;
    player.score += delta;
    this.history.push({
      playerId,
      delta,
      questionId,
      timestamp: Date.now()
    });
    this._emit();
    return true;
  }

  removePoints(playerId, delta = 1, questionId = null) {
    return this.addPoints(playerId, -Math.abs(delta), questionId);
  }

  undo() {
    const last = this.history.pop();
    if (!last) return null;
    const player = this.players.find((p) => p.id === last.playerId);
    if (player) {
      player.score -= last.delta;
    }
    this._emit();
    return last;
  }

  canUndo() {
    return this.history.length > 0;
  }

  resetScores() {
    for (const p of this.players) {
      p.score = 0;
    }
    this.history = [];
    this._emit();
  }

  /**
   * Returns sorted standings with competition ranking (1, 1, 3 on ties) and tie detection.
   */
  getStandings() {
    const sorted = [...this.players].sort((a, b) => b.score - a.score);
    const standings = [];
    let currentRank = 1;
    for (let i = 0; i < sorted.length; i++) {
      if (i > 0 && sorted[i].score < sorted[i - 1].score) {
        currentRank = i + 1;
      }
      standings.push({
        ...sorted[i],
        rank: currentRank,
        isWinner: currentRank === 1
      });
    }
    const winners = standings.filter((s) => s.rank === 1);
    const isTie = winners.length > 1;
    const allZero = standings.every((s) => s.score === 0);

    return {
      standings,
      winners,
      isTie,
      allZero
    };
  }

  getSnapshot() {
    return {
      enabled: this.enabled,
      players: this.players.map((p) => ({ ...p })),
      canUndo: this.canUndo(),
      ...this.getStandings()
    };
  }
}
