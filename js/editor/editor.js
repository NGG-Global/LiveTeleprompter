/**
 * Home Screen & Hebrew Script Editor controller.
 * Manages mode toggle, autosave draft, live word count / reading time / question count,
 * live game syntax validation, example loading, import/export, and clear with confirmation.
 */

import { computeScriptMetrics, formatDurationHebrew } from "../teleprompter/tokenizer.js";
import { parseGameScript } from "../game/parser.js";
import { readScriptFile } from "./importer.js";
import { exportScriptToFile } from "./exporter.js";
import { el, clearElement, showToast, showConfirmDialog } from "../utils/dom.js";

export const EXAMPLES = [
  {
    id: "teleprompter-demo",
    title: "נחיתה על הירח (טלפרומפטר)",
    subtitle: "דוגמה לקריאה קולית עם שנים, ראשי תיבות וניקוד",
    mode: "teleprompter",
    path: "./examples/teleprompter-demo.txt",
    fallbackContent: `בשנת 1969 הפך ניל ארמסטרונג לאדם הראשון שדרך על אדמת הירח. לצדו השתתף במשימה גם באז אולדרין, בעוד מייקל קולינס המתין להם במסלול סביב הירח בחללית האם.\n\nרגע לפני הנחיתה, המחשב של רכב הנחיתה של נאס״א התריע על עומס חישובי, ונשארו פחות משלושים שניות של דלק. למרות הלחץ, ארמסטרונג נטל שליטה ידנית והנחית את רכב הנחיתה בבטחה בים השלווה.\n\nכמעט שש מאות מיליון בני אדם ברחבי העולם צפו בשידור הישיר בטלוויזיה. ההיסטוריה מספרת שגם ביְרוּשָׁלַיִם ובתל־אביב התכנסו משפחות וחברים סביב מקלטי הטלוויזיה הבודדים בשכונה כדי לראות את הצעד הקטן לאדם.\n\nעשרים ואחת שנים קודם לכן, בשנת 1948, רק מעטים דמיינו שאנושות שלמה תצפה בשידור חי מהחלל. היום, הטלפון שנמצא בכיס של כל אחד מאיתנו חזק באלפי מונים מהמחשב שהוביל את אפולו 11 אל הירח ובחזרה.`
  },
  {
    id: "trivia-demo",
    title: "ערב טריוויה חברתי (3 סיבובים)",
    subtitle: "שאלות, רמזים, תשובות מוסתרות, טיימר וניקוד",
    mode: "game",
    path: "./examples/trivia-demo.md",
    fallbackContent: `# סיבוב ראשון | היסטוריה וחלל\n\nבשנת 1969 התרחש אחד האירועים המשמעותיים ביותר בתולדות האנושות. משימה אחת של נאס״א הצליחה לעשות משהו שאיש לא עשה לפניה, ומיליוני צופים ברחבי העולם עצרו את הנשימה.\n\n[QUESTION]\nמי היה האדם הראשון שדרך על אדמת הירח?\n\n[POINTS:2]\n\n[TIMER:30]\n\n[HINT]\nשם המשפחה שלו מתחיל באות א׳, והוא היה מפקד משימת אפולו 11.\n\n[ANSWER]\nניל ארמסטרונג.\n\n[CONTINUE]\nארמסטרונג היה מפקד משימת אפולו 11, ולצדו נחת על הירח גם באז אולדרין. מייקל קולינס נשאר להקיף את הירח ולחכות להם לשובם בשלום.\n\n[NEXT]\n\n# סיבוב שני | מדע וחיי היומיום\n\nכולנו מכירים את המונח פסטור, בעיקר בהקשר של מוצרי חלב שנשמרים טריים הרבה יותר זמן. אבל התהליך הזה נולד בכלל כדי להציל את תעשיית היין והבירה בצרפת במאה התשע־עשרה.\n\n[QUESTION]\nעל שם איזה מדען נקרא תהליך הפסטור?\n\n[POINTS:2]\n\n[TIMER:25]\n\n[HINT]\nמדען צרפתי פורץ דרך ששמו הפרטי הוא לואי.\n\n[ANSWER]\nלואי פסטר.\n\n[CONTINUE]\nלואי פסטר היה מהדמויות המרכזיות בהתפתחות המיקרוביולוגיה המודרנית, וגילה גם את החיסון הראשון נגד כלבת.\n\n[NEXT]\n\n# סיבוב שלישי | גיאוגרפיה מפתיעה\n\nלפעמים נדמה לנו שאנחנו מכירים את מפת העולם בעל־פה, עד שמגלים עובדה קטנה שהופכת את כל האינטואיציה. יש מדינה אחת שאם מותחים ממנה קו ישר צפונה או דרומה, מגלים כמה רחוקה היא באמת משכנותיה.\n\n[QUESTION]\nאיזו עיר היא בירת אוסטרליה?\n\n[POINTS:3]\n\n[TIMER:20]\n\n[HINT]\nזו לא סידני ולא מלבורן — היא נבנתה במיוחד כפשרה ביניהן.\n\n[ANSWER]\nקנברה.\n\n[CONTINUE]\nבסוף המאה התשע־עשרה סידני ומלבורן רבו ביניהן מי תהיה הבירה, ולכן בשנת 1908 החליטו להקים עיר חדשה לגמרי באמצע הדרך — קנברה.\n\n[NEXT]`
  },
  {
    id: "advanced-demo",
    title: "טריוויה מתקדמת (תמונה, עצירה ותורות)",
    subtitle: "מדגים [IMAGE], [PAUSE], [PLAYER] ומספר רמזים",
    mode: "game",
    path: "./examples/advanced-demo.md",
    fallbackContent: `# סיבוב ראשון | תעלומות היסטוריות\n\n[IMAGE:assets/images/apollo-moon.svg]\n\nבלילה של העשרים ביולי 1969, חללית קטנה עם רגליים דקות התקרבה לפני השטח של הירח. שני אסטרונאוטים הביטו דרך חלונות זעירים וחיפשו משטח ישר לנחות עליו.\n\n[PAUSE]\n\nעוד לפני שהניחו רגל על הקרקע, הם הבחינו באור מהבהב במחשב הניווט. הדופק של מפקד המשימה קפץ למאה וחמישים פעימות בדקה.\n\n[QUESTION]\nמה היה שמה של המשימה שהנחיתה בני אדם על הירח בפעם הראשונה?\n\n[PLAYER:1]\n\n[POINTS:2]\n\n[TIMER:30]\n\n[HINT]\nהשם לקוח מהמיתולוגיה היוונית וכולל את המספר 11.\n\n[HINT]\nהיא נקראת על שם אל השמש והאור במיתולוגיה היוונית.\n\n[ANSWER]\nאפולו 11.\n\n[CONTINUE]\nאפולו 11 שוגרה ממרכז החלל קנדי בפלורידה והחזירה לכדור הארץ כעשרים ואחד קילוגרם של דגימות סלע ואבק מהירח.\n\n[NEXT]\n\n# סיבוב שני | שפה ותרבות\n\nבעברית המודרנית אנחנו משתמשים בעשרות מילים יומיומיות שאף אחד כמעט לא חושב על המקור שלהן. חלקן נולדו בתוך שנים בודדות והפכו לחלק טבעי מהשיחה של כולנו.\n\n[QUESTION]\nאיזו מילה עברית חודשה על ידי אליעזר בן־יהודה כדי לתאר כלי תחבורה דו־גלגלי?\n\n[PLAYER:2]\n\n[POINTS:3]\n\n[TIMER:25]\n\n[HINT]\nהמילה בנויה מהמילה "אופן" בצורת זוגי.\n\n[ANSWER]\nאופניים.\n\n[CONTINUE]\nאליעזר בן־יהודה וחוג מחיי השפה יצרו מילים רבות שנשמעות היום מובנות מאליהן, כמו גלידה, עיתון, מילון ורכבת.\n\n[NEXT]`
  }
];

export class ScriptEditorController {
  constructor({ storage, settingsManager, onLaunch, onOpenSyntaxGuide, onOpenPlayersSetup }) {
    this.storage = storage;
    this.settingsManager = settingsManager;
    this.onLaunch = onLaunch;
    this.onOpenSyntaxGuide = onOpenSyntaxGuide;
    this.onOpenPlayersSetup = onOpenPlayersSetup;

    this.currentScriptId = null;
    this.mode = "teleprompter";
    this._autosaveTimer = null;
    this._lastParsedGame = null;

    this._bindDom();
    this._restoreDraft();
    this._refreshMetricsAndValidation();
  }

  _bindDom() {
    this.titleInput = document.getElementById("script-title-input");
    this.textarea = document.getElementById("script-editor-textarea");
    this.modeBtns = document.querySelectorAll("[data-mode-btn]");
    this.statWords = document.getElementById("stat-words");
    this.statDuration = document.getElementById("stat-duration");
    this.statQuestionsWrap = document.getElementById("stat-questions-wrap");
    this.statQuestions = document.getElementById("stat-questions");
    this.draftStatus = document.getElementById("draft-status");
    this.validationBox = document.getElementById("editor-validation");
    this.gameStrip = document.getElementById("game-mode-strip");
    this.scoringQuickToggle = document.getElementById("quick-scoring-toggle");
    this.startBtn = document.getElementById("btn-start-playback");
    this.fileInput = document.getElementById("import-file-input");

    this.exampleBtn = document.getElementById("btn-load-example");
    this.exampleDropdown = document.getElementById("example-dropdown");

    // Mode buttons
    this.modeBtns.forEach((btn) => {
      btn.addEventListener("click", () => {
        this.setMode(btn.dataset.modeBtn);
      });
    });

    // Live editing
    this.textarea.addEventListener("input", () => {
      this._refreshMetricsAndValidation();
      this._scheduleDraftSave();
    });

    this.titleInput.addEventListener("input", () => {
      this._scheduleDraftSave();
    });

    // Clear button
    document.getElementById("btn-clear-editor")?.addEventListener("click", () => this.clearEditor());

    // Export button
    document.getElementById("btn-export-script")?.addEventListener("click", () => this.exportCurrent());

    // Import button
    document.getElementById("btn-import-file")?.addEventListener("click", () => this.fileInput.click());
    this.fileInput?.addEventListener("change", (e) => this._handleImportFile(e));

    // Save to library button
    document.getElementById("btn-save-library")?.addEventListener("click", () => this.saveToLibrary());

    // Syntax guide & players quick buttons
    document.getElementById("btn-syntax-guide")?.addEventListener("click", () => this.onOpenSyntaxGuide?.());
    document.getElementById("btn-quick-players")?.addEventListener("click", () => this.onOpenPlayersSetup?.());

    if (this.scoringQuickToggle) {
      this.scoringQuickToggle.checked = Boolean(this.settingsManager.get("scoringEnabled"));
      this.scoringQuickToggle.addEventListener("change", () => {
        this.settingsManager.update({ scoringEnabled: this.scoringQuickToggle.checked });
      });
      this.settingsManager.subscribe((s) => {
        if (this.scoringQuickToggle) {
          this.scoringQuickToggle.checked = Boolean(s.scoringEnabled);
        }
      });
    }

    // Example dropdown menu
    this._renderExampleDropdown();
    this.exampleBtn?.addEventListener("click", (e) => {
      e.stopPropagation();
      const open = !this.exampleDropdown.hidden;
      this.exampleDropdown.hidden = open;
      this.exampleBtn.setAttribute("aria-expanded", String(!open));
    });

    document.addEventListener("click", (e) => {
      if (this.exampleDropdown && !this.exampleDropdown.hidden) {
        if (!this.exampleDropdown.contains(e.target) && e.target !== this.exampleBtn) {
          this.exampleDropdown.hidden = true;
          this.exampleBtn?.setAttribute("aria-expanded", "false");
        }
      }
    });

    // Primary CTA: Start!
    this.startBtn?.addEventListener("click", () => this.launch());
  }

  _renderExampleDropdown() {
    if (!this.exampleDropdown) return;
    clearElement(this.exampleDropdown);
    for (const ex of EXAMPLES) {
      this.exampleDropdown.appendChild(
        el("button", {
          type: "button",
          className: "example-dropdown-item",
          onClick: () => {
            this.exampleDropdown.hidden = true;
            this.exampleBtn?.setAttribute("aria-expanded", "false");
            this.loadExample(ex);
          }
        }, [
          el("span", { className: "example-dropdown-title", textContent: ex.title }),
          el("span", { className: "example-dropdown-sub", textContent: ex.subtitle })
        ])
      );
    }
  }

  async loadExample(exampleObj) {
    let text = "";
    try {
      const resp = await fetch(exampleObj.path);
      if (resp.ok) {
        text = await resp.text();
      }
    } catch {
      // Fall back to embedded example copy
    }
    if (!text && exampleObj.fallbackContent) {
      text = exampleObj.fallbackContent;
    }
    if (!text) {
      showToast("לא ניתן היה לטעון את קובץ הדוגמה.", "error");
      return;
    }
    this.loadScript({
      id: null,
      title: exampleObj.title,
      content: text,
      mode: exampleObj.mode
    });
    showToast(`נטענה הדוגמה: ${exampleObj.title}`, "success");
  }

  setMode(nextMode) {
    this.mode = nextMode === "game" ? "game" : "teleprompter";
    this.modeBtns.forEach((btn) => {
      const active = btn.dataset.modeBtn === this.mode;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-pressed", String(active));
    });
    if (this.gameStrip) {
      this.gameStrip.hidden = this.mode !== "game";
    }
    if (this.statQuestionsWrap) {
      this.statQuestionsWrap.hidden = this.mode !== "game";
    }
    this._refreshMetricsAndValidation();
    this._scheduleDraftSave();
  }

  loadScript({ id = null, title = "", content = "", mode = "teleprompter" }) {
    this.currentScriptId = id;
    this.titleInput.value = title;
    this.textarea.value = content;
    this.setMode(mode);
    this._refreshMetricsAndValidation();
    this._saveDraftNow();
  }

  getState() {
    const content = this.textarea.value;
    const metrics = computeScriptMetrics(content);
    const parsedGame = this.mode === "game"
      ? parseGameScript(content, { defaultTimerDuration: this.settingsManager.get("defaultTimerDuration") })
      : null;

    return {
      id: this.currentScriptId,
      title: this.titleInput.value.trim(),
      content,
      mode: this.mode,
      wordCount: metrics.wordCount,
      estimatedSeconds: metrics.estimatedSeconds,
      questionCount: parsedGame ? parsedGame.questionCount : 0,
      parsedGame
    };
  }

  _refreshMetricsAndValidation() {
    const content = this.textarea.value;
    const metrics = computeScriptMetrics(content);
    this.statWords.textContent = String(metrics.wordCount);
    this.statDuration.textContent = formatDurationHebrew(metrics.estimatedSeconds);

    clearElement(this.validationBox);
    this.validationBox.hidden = true;
    this.validationBox.classList.remove("has-errors", "has-warnings");

    if (this.mode === "game") {
      const parsed = parseGameScript(content, {
        defaultTimerDuration: this.settingsManager.get("defaultTimerDuration")
      });
      this._lastParsedGame = parsed;
      this.statQuestions.textContent = String(parsed.questionCount);

      if (parsed.errors.length > 0) {
        this.validationBox.hidden = false;
        this.validationBox.classList.add("has-errors");
        for (const err of parsed.errors.slice(0, 5)) {
          this.validationBox.appendChild(
            el("div", { className: "editor-validation-item" }, [
              el("span", { className: "editor-validation-line", textContent: `שורה ${err.line}:` }),
              el("span", { textContent: err.message })
            ])
          );
        }
      } else if (parsed.warnings.length > 0 && content.trim().length > 0) {
        this.validationBox.hidden = false;
        this.validationBox.classList.add("has-warnings");
        for (const warn of parsed.warnings.slice(0, 3)) {
          this.validationBox.appendChild(
            el("div", { className: "editor-validation-item" }, [
              el("span", { className: "editor-validation-line", textContent: `לתשומת לב (שורה ${warn.line}):` }),
              el("span", { textContent: warn.message })
            ])
          );
        }
      }
    } else {
      this._lastParsedGame = null;
    }

    // Keep start button disabled visually or guard on click with helpful message
    const isEmpty = content.trim().length === 0;
    const hasGameErrors = this.mode === "game" && this._lastParsedGame && !this._lastParsedGame.valid;
    this.startBtn.disabled = isEmpty || Boolean(hasGameErrors);
  }

  _scheduleDraftSave() {
    if (this.draftStatus) this.draftStatus.textContent = "שומר טיוטה...";
    clearTimeout(this._autosaveTimer);
    this._autosaveTimer = setTimeout(() => this._saveDraftNow(), 450);
  }

  _saveDraftNow() {
    const ok = this.storage.saveDraft({
      id: this.currentScriptId,
      title: this.titleInput.value,
      content: this.textarea.value,
      mode: this.mode
    });
    if (this.draftStatus) {
      this.draftStatus.textContent = ok ? "הטיוטה נשמרה אוטומטית" : "לא ניתן לשמור טיוטה באחסון המקומי";
    }
  }

  _restoreDraft() {
    const draft = this.storage.loadDraft();
    if (draft && (draft.content || draft.title)) {
      this.currentScriptId = draft.id;
      this.titleInput.value = draft.title;
      this.textarea.value = draft.content;
      this.setMode(draft.mode);
      if (this.draftStatus) this.draftStatus.textContent = "שוחזרה הטיוטה האחרונה";
    } else {
      this.setMode("teleprompter");
    }
  }

  async clearEditor() {
    if (!this.textarea.value.trim() && !this.titleInput.value.trim()) return;
    const ok = await showConfirmDialog({
      title: "ניקוי העורך",
      message: "האם למחוק את הטקסט הנוכחי מהעורך? תסריטים שכבר נשמרו בספרייה לא ייפגעו.",
      confirmLabel: "ניקוי העורך",
      danger: true
    });
    if (!ok) return;
    this.currentScriptId = null;
    this.titleInput.value = "";
    this.textarea.value = "";
    this._refreshMetricsAndValidation();
    this._saveDraftNow();
    showToast("העורך נוקה.", "info");
  }

  async _handleImportFile(e) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      const { title, content, detectedMode } = await readScriptFile(file);
      this.loadScript({ id: null, title, content, mode: detectedMode });
      showToast(`הקובץ "${title}" יובא בהצלחה.`, "success");
    } catch (err) {
      showToast(err.message || "ייבוא הקובץ נכשל.", "error");
    }
  }

  exportCurrent() {
    const state = this.getState();
    if (!state.content.trim()) {
      showToast("אין תוכן לייצוא.", "error");
      return;
    }
    exportScriptToFile(state);
    showToast("התסריט יוצא לקובץ.", "success");
  }

  async saveToLibrary() {
    const state = this.getState();
    if (!state.content.trim()) {
      showToast("אי אפשר לשמור תסריט ריק בספרייה.", "error");
      return;
    }
    try {
      const saved = await this.storage.saveScript({
        id: state.id,
        title: state.title || "תסריט חדש",
        content: state.content,
        mode: state.mode,
        wordCount: state.wordCount,
        questionCount: state.questionCount
      });
      this.currentScriptId = saved.id;
      if (!this.titleInput.value.trim()) {
        this.titleInput.value = saved.title;
      }
      this._saveDraftNow();
      showToast(`התסריט "${saved.title}" נשמר בספרייה המקומית.`, "success");
    } catch (err) {
      showToast(err.message || "שמירה בספרייה נכשלה.", "error");
    }
  }

  launch() {
    const state = this.getState();
    if (!state.content.trim()) {
      showToast("הדביקו טקסט או טענו דוגמה לפני ההתחלה.", "error");
      this.textarea.focus();
      return;
    }
    if (state.mode === "game" && (!state.parsedGame || !state.parsedGame.valid)) {
      showToast("יש לתקן את שגיאות תחביר המשחק לפני ההתחלה.", "error");
      return;
    }
    this._saveDraftNow();
    this.onLaunch?.(state);
  }
}
