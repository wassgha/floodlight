"use client";

import { useCallback, useEffect, useState } from "react";
import {
  APPEARANCE_STORAGE_KEY,
  applyAppearance,
  loadAppearance,
  saveAppearance,
  type Appearance,
} from "@/lib/theme";

/**
 * Appearance preference (default light). Applies the `dark` class on <html>
 * and persists the choice. A blocking boot script in `layout.tsx` prevents FOUC.
 */
export function useAppearance() {
  const [appearance, setAppearanceState] = useState<Appearance>(loadAppearance);

  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (event.key === APPEARANCE_STORAGE_KEY || event.key === null) {
        setAppearanceState(loadAppearance());
      }
    };
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, []);

  const setAppearance = useCallback((next: Appearance) => {
    saveAppearance(next);
    applyAppearance(next);
    setAppearanceState(next);
  }, []);

  return { appearance, setAppearance, dark: appearance === "dark" };
}
