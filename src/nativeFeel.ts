const BROWSER_KEYS = new Set(["f3", "f5", "f7", "f12"]);
const BROWSER_CTRL_KEYS = new Set(["r", "p", "f", "g", "u", "j", "s", "o", "h", "+", "=", "-", "0"]);
const EDITABLE = "input, textarea, [contenteditable='true']";

function isBrowserShortcut(event: KeyboardEvent): boolean {
  const key = event.key.toLowerCase();
  if (BROWSER_KEYS.has(key)) return true;
  if (event.altKey && (key === "arrowleft" || key === "arrowright")) return true;
  return (event.ctrlKey || event.metaKey) && BROWSER_CTRL_KEYS.has(key);
}

export function suppressBrowserBehavior() {
  document.addEventListener("keydown", (event) => {
    if (isBrowserShortcut(event)) event.preventDefault();
  });
  document.addEventListener("contextmenu", (event) => {
    if (!(event.target as Element).closest(EDITABLE)) event.preventDefault();
  });
  document.addEventListener("dragstart", (event) => {
    if (!(event.target as Element).closest?.(EDITABLE)) event.preventDefault();
  });
  document.addEventListener("auxclick", (event) => event.preventDefault());
}
