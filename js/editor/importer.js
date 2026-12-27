/**
 * Safe local file importer for .txt and .md Hebrew scripts.
 */

export function readScriptFile(file) {
  return new Promise((resolve, reject) => {
    if (!file) {
      reject(new Error("לא נבחר קובץ."));
      return;
    }

    const name = file.name || "תסריט מיובא";
    const lower = name.toLowerCase();
    if (!lower.endsWith(".txt") && !lower.endsWith(".md") && !lower.endsWith(".markdown")) {
      reject(new Error("ניתן לייבא קובצי טקסט (.txt) או Markdown (.md) בלבד."));
      return;
    }

    if (file.size > 5 * 1024 * 1024) {
      reject(new Error("הקובץ גדול מדי (מעל 5MB)."));
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      const content = String(reader.result || "");
      const title = name.replace(/\.(txt|md|markdown)$/i, "").trim() || "תסריט מיובא";
      const detectedMode = /\[QUESTION\]/i.test(content) ? "game" : "teleprompter";
      resolve({ title, content, detectedMode });
    };
    reader.onerror = () => reject(new Error("קריאת הקובץ נכשלה."));
    reader.readAsText(file, "UTF-8");
  });
}
