/**
 * Persistent user settings stored in localStorage with CSS variable syncing.
 */

const SETTINGS_KEY = "horim_settings_v1";

export const PLAYER_COLORS = [
  "#FFD84D",
  "#65D6A3",
  "#FF8A65",
  "#A78BFA",
  "#60A5FA",
  "#F472B6",
  "#34D399",
  "#FBBF24"
];

export const HIGHLIGHT_SWATCHES = [
  { id: "yellow", label: "צהוב חורים", color: "#FFD84D", bg: "rgba(255, 216, 77, 0.16)" },
  { id: "mint", label: "מנטה", color: "#65D6A3", bg: "rgba(101, 214, 163, 0.16)" },
  { id: "coral", label: "אלמוג", color: "#FF8A65", bg: "rgba(255, 138, 101, 0.16)" },
  { id: "violet", label: "סגול בהיר", color: "#A78BFA", bg: "rgba(167, 139, 250, 0.18)" }
];

export const DEFAULT_SETTINGS = {
  // Reading
  fontSize: 44,
  lineHeight: 1.55,
  textWidth: 920,
  readingPosition: 35,
  highlightColor: "#FFD84D",
  readOpacity: 0.38,
  smoothScrollIntensity: 0.14,
  manualScrollSpeed: 48, // pixels per second

  // Speech
  voiceTrackingEnabled: true,
  voiceSensitivity: "balanced", // conservative | balanced | responsive
  autoRestartRecognition: true,
  micConsentShown: false,

  // Display
  preferFullscreen: false,
  showProgressBar: true,
  autoHideControls: true,
  keepScreenAwake: true,
  reducedMotion: false,

  // Game
  scoringEnabled: false,
  defaultTimerDuration: 30,
  timerSoundEnabled: true,
  players: [
    { id: "p1", name: "קבוצה 1", color: PLAYER_COLORS[0] },
    { id: "p2", name: "קבוצה 2", color: PLAYER_COLORS[1] }
  ]
};

export class SettingsManager {
  constructor() {
    this.settings = this._load();
    this._listeners = new Set();
  }

  _load() {
    try {
      if (typeof localStorage === "undefined") {
        return structuredClone(DEFAULT_SETTINGS);
      }
      const raw = localStorage.getItem(SETTINGS_KEY);
      if (!raw) return structuredClone(DEFAULT_SETTINGS);
      const parsed = JSON.parse(raw);
      return this._mergeDefaults(parsed);
    } catch {
      return structuredClone(DEFAULT_SETTINGS);
    }
  }

  _mergeDefaults(partial) {
    const merged = { ...structuredClone(DEFAULT_SETTINGS), ...(partial || {}) };
    if (!Array.isArray(merged.players) || merged.players.length < 2) {
      merged.players = structuredClone(DEFAULT_SETTINGS.players);
    } else {
      merged.players = merged.players.slice(0, 8).map((p, i) => ({
        id: p.id || `p${i + 1}`,
        name: typeof p.name === "string" && p.name.trim() ? p.name.trim() : `משתתף ${i + 1}`,
        color: p.color || PLAYER_COLORS[i % PLAYER_COLORS.length]
      }));
    }
    return merged;
  }

  getAll() {
    return this.settings;
  }

  get(key) {
    return this.settings[key];
  }

  update(patch) {
    this.settings = this._mergeDefaults({ ...this.settings, ...patch });
    this._save();
    this.applyToDocument();
    for (const fn of this._listeners) {
      try { fn(this.settings, patch); } catch { /* ignore listener error */ }
    }
    return this.settings;
  }

  reset() {
    const keptConsent = this.settings.micConsentShown;
    this.settings = structuredClone(DEFAULT_SETTINGS);
    this.settings.micConsentShown = keptConsent;
    this._save();
    this.applyToDocument();
    for (const fn of this._listeners) {
      try { fn(this.settings, this.settings); } catch { /* ignore */ }
    }
    return this.settings;
  }

  subscribe(fn) {
    this._listeners.add(fn);
    return () => this._listeners.delete(fn);
  }

  _save() {
    try {
      if (typeof localStorage !== "undefined") {
        localStorage.setItem(SETTINGS_KEY, JSON.stringify(this.settings));
      }
    } catch {
      // Storage unavailable or quota exceeded; keep in-memory state
    }
  }

  applyToDocument() {
    if (typeof document === "undefined") return;
    const root = document.documentElement;
    const s = this.settings;
    const swatch = HIGHLIGHT_SWATCHES.find((sw) => sw.color === s.highlightColor) || HIGHLIGHT_SWATCHES[0];
    root.style.setProperty("--tp-font-size", `${s.fontSize}px`);
    root.style.setProperty("--tp-line-height", String(s.lineHeight));
    root.style.setProperty("--tp-max-width", `${s.textWidth}px`);
    root.style.setProperty("--tp-highlight", swatch.color);
    root.style.setProperty("--tp-highlight-bg", swatch.bg);
    root.style.setProperty("--tp-read-opacity", String(s.readOpacity));
    root.style.setProperty("--tp-reading-anchor", `${s.readingPosition}%`);
    root.classList.toggle("reduced-motion", Boolean(s.reducedMotion));
  }
}
