/**
 * Local Script Library modal UI backed by IndexedDB (ScriptStorage).
 * Supports search, open/edit, rename, duplicate, export, import, and delete with confirmation.
 */

import { el, clearElement, createIcon, showToast, showConfirmDialog, showPromptDialog } from "../utils/dom.js";
import { exportScriptToFile } from "../editor/exporter.js";
import { readScriptFile } from "../editor/importer.js";
import { computeScriptMetrics } from "../teleprompter/tokenizer.js";
import { parseGameScript } from "../game/parser.js";

function formatHebrewDate(ts) {
  if (!ts) return "";
  try {
    return new Intl.DateTimeFormat("he-IL", {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit"
    }).format(new Date(ts));
  } catch {
    return "";
  }
}

export class LibraryModal {
  constructor({ storage, onOpenScript }) {
    this.storage = storage;
    this.onOpenScript = onOpenScript;
    this.backdrop = null;
    this.searchQuery = "";
    this.scripts = [];
  }

  async open() {
    this.close();
    this.scripts = await this.storage.listScripts();

    const fileInput = el("input", {
      type: "file",
      accept: ".txt,.md,.markdown",
      hidden: true,
      onChange: async (e) => {
        const file = e.target.files?.[0];
        e.target.value = "";
        if (!file) return;
        try {
          const { title, content, detectedMode } = await readScriptFile(file);
          const metrics = computeScriptMetrics(content);
          const qCount = detectedMode === "game" ? parseGameScript(content).questionCount : 0;
          await this.storage.saveScript({
            title,
            content,
            mode: detectedMode,
            wordCount: metrics.wordCount,
            questionCount: qCount
          });
          showToast(`"${title}" יובא לספרייה.`, "success");
          this.scripts = await this.storage.listScripts();
          this._renderList(listContainer);
        } catch (err) {
          showToast(err.message || "ייבוא לספרייה נכשל.", "error");
        }
      }
    });

    const searchInput = el("input", {
      type: "search",
      className: "input-text library-search",
      placeholder: "חיפוש תסריט לפי שם או תוכן...",
      value: this.searchQuery,
      onInput: (e) => {
        this.searchQuery = e.target.value.trim().toLowerCase();
        this._renderList(listContainer);
      }
    });

    const listContainer = el("div", { className: "library-list" });
    this._renderList(listContainer);

    const onKey = (e) => {
      if (e.key === "Escape") this.close();
    };
    this._onKey = onKey;
    document.addEventListener("keydown", onKey);

    this.backdrop = el("div", {
      className: "modal-backdrop",
      role: "dialog",
      "aria-modal": "true",
      "aria-label": "ספריית תסריטים מקומית",
      onClick: (e) => {
        if (e.target === this.backdrop) this.close();
      }
    }, [
      el("div", { className: "modal-panel modal-panel-wide" }, [
        el("div", { className: "modal-header" }, [
          el("h2", { className: "modal-title", textContent: "ספריית התסריטים שלי" }),
          el("button", {
            className: "btn btn-ghost btn-icon",
            "aria-label": "סגירה",
            onClick: () => this.close()
          }, createIcon("close"))
        ]),
        el("div", { className: "modal-body" }, [
          el("div", { className: "library-notice" }, [
            "התסריטים נשמרים באופן מקומי בלבד במכשיר ובדפדפן הנוכחי (IndexedDB) ואינם מועלים לשרת חיצוני. ניקוי נתוני הדפדפן עלול למחוק אותם — מומלץ לייצא גיבוי לתסריטים חשובים."
          ]),
          el("div", { className: "library-toolbar" }, [
            searchInput,
            el("button", {
              className: "btn btn-secondary btn-sm",
              onClick: () => fileInput.click()
            }, [createIcon("upload", 16), "ייבוא קובץ"]),
            fileInput
          ]),
          listContainer
        ]),
        el("div", { className: "modal-footer" }, [
          el("button", {
            className: "btn btn-secondary",
            textContent: "סגירה",
            onClick: () => this.close()
          })
        ])
      ])
    ]);

    document.body.appendChild(this.backdrop);
    searchInput.focus();
  }

  _renderList(container) {
    clearElement(container);
    const filtered = this.scripts.filter((s) => {
      if (!this.searchQuery) return true;
      return (
        s.title.toLowerCase().includes(this.searchQuery) ||
        s.content.toLowerCase().includes(this.searchQuery)
      );
    });

    if (filtered.length === 0) {
      container.appendChild(
        el("div", { className: "library-empty" }, [
          this.scripts.length === 0
            ? "הספרייה ריקה כרגע. כתבו תסריט בעורך ולחצו על \"שמירה בספרייה\"."
            : "לא נמצאו תסריטים תואמים לחיפוש."
        ])
      );
      return;
    }

    for (const item of filtered) {
      const modeBadge = item.mode === "game"
        ? el("span", { className: "pill pill-accent", textContent: "משחק" })
        : el("span", { className: "pill", textContent: "טלפרומפטר" });

      const metaParts = [
        modeBadge,
        el("span", { textContent: `${item.wordCount || 0} מילים` })
      ];
      if (item.mode === "game") {
        metaParts.push(el("span", { textContent: `${item.questionCount || 0} שאלות` }));
      }
      if (item.updatedAt) {
        metaParts.push(el("span", { textContent: `עודכן: ${formatHebrewDate(item.updatedAt)}` }));
      }

      container.appendChild(
        el("div", { className: "library-item" }, [
          el("div", { className: "library-item-info" }, [
            el("h3", { className: "library-item-title", textContent: item.title }),
            el("div", { className: "library-item-meta" }, metaParts)
          ]),
          el("div", { className: "library-item-actions" }, [
            el("button", {
              className: "btn btn-primary btn-sm",
              textContent: "פתיחה",
              onClick: () => {
                this.onOpenScript?.(item);
                this.close();
              }
            }),
            el("button", {
              className: "btn btn-ghost btn-icon",
              title: "שינוי שם",
              "aria-label": `שינוי שם לתסריט ${item.title}`,
              onClick: async () => {
                const nextName = await showPromptDialog({
                  title: "שינוי שם תסריט",
                  label: "שם חדש:",
                  initialValue: item.title
                });
                if (!nextName) return;
                await this.storage.renameScript(item.id, nextName);
                this.scripts = await this.storage.listScripts();
                this._renderList(container);
                showToast("שם התסריט עודכן.", "success");
              }
            }, createIcon("edit", 16)),
            el("button", {
              className: "btn btn-ghost btn-icon",
              title: "שכפול",
              "aria-label": `שכפול תסריט ${item.title}`,
              onClick: async () => {
                await this.storage.duplicateScript(item.id);
                this.scripts = await this.storage.listScripts();
                this._renderList(container);
                showToast("התסריט שוכפל.", "success");
              }
            }, createIcon("copy", 16)),
            el("button", {
              className: "btn btn-ghost btn-icon",
              title: "ייצוא לקובץ",
              "aria-label": `ייצוא תסריט ${item.title}`,
              onClick: () => {
                exportScriptToFile(item);
                showToast("התסריט יוצא.", "info");
              }
            }, createIcon("download", 16)),
            el("button", {
              className: "btn btn-ghost btn-icon",
              title: "מחיקה",
              "aria-label": `מחיקת תסריט ${item.title}`,
              onClick: async () => {
                const ok = await showConfirmDialog({
                  title: "מחיקת תסריט",
                  message: `האם למחוק לצמיתות את "${item.title}" מהספרייה המקומית?`,
                  confirmLabel: "מחיקה",
                  danger: true
                });
                if (!ok) return;
                await this.storage.deleteScript(item.id);
                this.scripts = await this.storage.listScripts();
                this._renderList(container);
                showToast("התסריט נמחק.", "info");
              }
            }, createIcon("trash", 16))
          ])
        ])
      );
    }
  }

  close() {
    if (this._onKey) {
      document.removeEventListener("keydown", this._onKey);
      this._onKey = null;
    }
    if (this.backdrop) {
      this.backdrop.remove();
      this.backdrop = null;
    }
  }
}
