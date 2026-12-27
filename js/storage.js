/**
 * Local storage layer: IndexedDB for the script library with graceful fallback,
 * plus localStorage for draft autosave recovery.
 */

const DB_NAME = "horim_library_db";
const DB_VERSION = 1;
const STORE_NAME = "scripts";
const FALLBACK_SCRIPTS_KEY = "horim_library_fallback_v1";
const DRAFT_KEY = "horim_draft_v1";

function generateId() {
  if (typeof crypto !== "undefined" && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return `script_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

export class ScriptStorage {
  constructor() {
    this._dbPromise = null;
    this._useFallback = false;
  }

  async _openDb() {
    if (this._useFallback) return null;
    if (typeof indexedDB === "undefined") {
      this._useFallback = true;
      return null;
    }
    if (this._dbPromise) return this._dbPromise;

    this._dbPromise = new Promise((resolve) => {
      try {
        const req = indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(STORE_NAME)) {
            const store = db.createObjectStore(STORE_NAME, { keyPath: "id" });
            store.createIndex("updatedAt", "updatedAt", { unique: false });
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => {
          this._useFallback = true;
          resolve(null);
        };
      } catch {
        this._useFallback = true;
        resolve(null);
      }
    });
    return this._dbPromise;
  }

  _readFallback() {
    try {
      const raw = localStorage.getItem(FALLBACK_SCRIPTS_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  _writeFallback(list) {
    try {
      localStorage.setItem(FALLBACK_SCRIPTS_KEY, JSON.stringify(list));
      return true;
    } catch {
      return false;
    }
  }

  async listScripts() {
    const db = await this._openDb();
    if (!db) {
      return this._readFallback().sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    }
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, "readonly");
        const store = tx.objectStore(STORE_NAME);
        const req = store.getAll();
        req.onsuccess = () => {
          const items = Array.isArray(req.result) ? req.result : [];
          items.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
          resolve(items);
        };
        req.onerror = () => resolve(this._readFallback());
      } catch {
        resolve(this._readFallback());
      }
    });
  }

  async saveScript(scriptData) {
    const now = Date.now();
    const record = {
      id: scriptData.id || generateId(),
      title: (scriptData.title || "").trim() || "תסריט ללא שם",
      content: String(scriptData.content || ""),
      mode: scriptData.mode === "game" ? "game" : "teleprompter",
      wordCount: Number(scriptData.wordCount) || 0,
      questionCount: Number(scriptData.questionCount) || 0,
      createdAt: scriptData.createdAt || now,
      updatedAt: now
    };

    const db = await this._openDb();
    if (!db) {
      const list = this._readFallback().filter((item) => item.id !== record.id);
      list.unshift(record);
      const ok = this._writeFallback(list);
      if (!ok) throw new Error("לא ניתן לשמור באחסון המקומי — ייתכן שהאחסון מלא.");
      return record;
    }

    return new Promise((resolve, reject) => {
      try {
        const tx = db.transaction(STORE_NAME, "readwrite");
        const store = tx.objectStore(STORE_NAME);
        const req = store.put(record);
        req.onsuccess = () => resolve(record);
        req.onerror = () => {
          reject(new Error("שמירת התסריט נכשלה — ייתכן שמכסת האחסון בדפדפן מלאה."));
        };
      } catch (err) {
        reject(err);
      }
    });
  }

  async deleteScript(id) {
    const db = await this._openDb();
    if (!db) {
      const list = this._readFallback().filter((item) => item.id !== id);
      this._writeFallback(list);
      return;
    }
    return new Promise((resolve, reject) => {
      try {
        const tx = db.transaction(STORE_NAME, "readwrite");
        const req = tx.objectStore(STORE_NAME).delete(id);
        req.onsuccess = () => resolve();
        req.onerror = () => reject(new Error("מחיקת התסריט נכשלה."));
      } catch (err) {
        reject(err);
      }
    });
  }

  async renameScript(id, newTitle) {
    const scripts = await this.listScripts();
    const found = scripts.find((s) => s.id === id);
    if (!found) return null;
    return this.saveScript({ ...found, title: newTitle.trim() || found.title });
  }

  async duplicateScript(id) {
    const scripts = await this.listScripts();
    const found = scripts.find((s) => s.id === id);
    if (!found) return null;
    return this.saveScript({
      ...found,
      id: generateId(),
      title: `${found.title} (עותק)`,
      createdAt: Date.now()
    });
  }

  saveDraft(draft) {
    try {
      if (typeof localStorage === "undefined") return false;
      localStorage.setItem(
        DRAFT_KEY,
        JSON.stringify({
          id: draft.id || null,
          title: draft.title || "",
          content: draft.content || "",
          mode: draft.mode === "game" ? "game" : "teleprompter",
          savedAt: Date.now()
        })
      );
      return true;
    } catch {
      return false;
    }
  }

  loadDraft() {
    try {
      if (typeof localStorage === "undefined") return null;
      const raw = localStorage.getItem(DRAFT_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (typeof parsed !== "object" || parsed === null) return null;
      return {
        id: parsed.id || null,
        title: typeof parsed.title === "string" ? parsed.title : "",
        content: typeof parsed.content === "string" ? parsed.content : "",
        mode: parsed.mode === "game" ? "game" : "teleprompter",
        savedAt: parsed.savedAt || null
      };
    } catch {
      return null;
    }
  }
}
