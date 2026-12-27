/**
 * Local file exporter for saving scripts as .txt or .md files.
 */

export function exportScriptToFile({ title, content, mode }) {
  const safeBase = (title || "horim-script")
    .trim()
    .replace(/[\\/:*?"<>|]+/g, "-")
    .replace(/\s+/g, "_")
    .slice(0, 64) || "horim-script";

  const ext = mode === "game" ? "md" : "txt";
  const filename = `${safeBase}.${ext}`;

  const blob = new Blob([String(content || "")], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
