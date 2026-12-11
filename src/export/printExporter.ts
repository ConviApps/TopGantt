const PRINT_SHEET_ID = "topgantt-print-sheet";
const PRINT_BODY_CLASS = "topgantt-printing-svg";

/**
 * Mounts a standalone vector SVG (generated with the Export Modal's exact zoom,
 * theme, date-range crop, and toggles) into a dedicated print-only container using
 * DOMParser + `importNode` (no `innerHTML`), invokes `window.print()`, and cleans up
 * on `afterprint`.
 */
export function printGanttSvg(svgMarkup: string): boolean {
  if (typeof document === "undefined" || typeof window === "undefined") {
    return false;
  }

  const parser = new DOMParser();
  const parsedDoc = parser.parseFromString(svgMarkup, "image/svg+xml");
  const svgEl = parsedDoc.documentElement;
  if (!svgEl || svgEl.tagName.toLowerCase() !== "svg") {
    return false;
  }

  let container = document.getElementById(PRINT_SHEET_ID);
  if (!container) {
    container = document.createElement("div");
    container.id = PRINT_SHEET_ID;
    container.className = "print-only-sheet";
    document.body.appendChild(container);
  }

  container.replaceChildren(document.importNode(svgEl, true));
  document.body.classList.add(PRINT_BODY_CLASS);

  const cleanup = () => {
    document.body.classList.remove(PRINT_BODY_CLASS);
    const existing = document.getElementById(PRINT_SHEET_ID);
    existing?.replaceChildren();
    window.removeEventListener("afterprint", cleanup);
  };

  window.addEventListener("afterprint", cleanup, { once: true });
  requestAnimationFrame(() => {
    window.print();
  });

  return true;
}
