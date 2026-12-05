/**
 * True when a keystroke belongs to a text field rather than the global
 * shortcuts. File inputs are excluded on purpose: a hidden `<input type="file">`
 * keeps focus after the picker closes.
 */
export function isTypingTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el) return false;
  if (el.isContentEditable) return true;
  if (el.tagName === "TEXTAREA") return true;
  return el.tagName === "INPUT" && (el as HTMLInputElement).type !== "file";
}

export function modifierSymbol(): string {
  if (typeof navigator === "undefined") return "Ctrl";
  return /mac/i.test(navigator.platform) || /mac os x/i.test(navigator.userAgent)
    ? "⌘"
    : "Ctrl";
}
