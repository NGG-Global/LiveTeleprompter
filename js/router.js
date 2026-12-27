/**
 * Lightweight client-side view router & URL flag reader.
 */

export function isDebugModeEnabled() {
  if (typeof window === "undefined") return false;
  try {
    const params = new URLSearchParams(window.location.search);
    return params.get("debug") === "1";
  } catch {
    return false;
  }
}

export class ViewRouter {
  constructor(viewsMap) {
    this.views = viewsMap; // { home: HTMLElement, player: HTMLElement }
    this.currentView = "home";
  }

  go(viewName) {
    if (!this.views[viewName]) return;
    this.currentView = viewName;
    for (const [name, node] of Object.entries(this.views)) {
      node.classList.toggle("is-hidden", name !== viewName);
    }
  }
}
