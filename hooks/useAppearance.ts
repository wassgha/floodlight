"use client";

import { useSyncExternalStore } from "react";
import { applyAppearance, saveAppearance, type Appearance } from "@/lib/theme";

function subscribeAppearance(onChange: () => void) {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
  return () => observer.disconnect();
}

function getAppearance(): Appearance {
  return document.documentElement.classList.contains("dark") ? "dark" : "light";
}

function getServerAppearance(): null {
  return null;
}

function setAppearance(next: Appearance) {
  applyAppearance(next);
  saveAppearance(next);
}

/** Read the theme applied by the layout before paint and synced across windows. */
export function useAppearance() {
  const appearance = useSyncExternalStore(subscribeAppearance, getAppearance, getServerAppearance);
  return { appearance, setAppearance, dark: appearance === "dark" };
}
