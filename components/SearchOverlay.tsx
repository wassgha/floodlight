"use client";

import { useEffect, useState } from "react";
import SearchPalette from "./SearchPalette";
import { useI18n } from "./I18nProvider";
import { getFileSource } from "@/lib/files/source";
import { applyAppearance, loadAppearance } from "@/lib/theme";
import type { FileEntry } from "@/lib/files/types";
import type { SearchHit } from "@/lib/engine/types";

/**
 * Frameless Spotlight-style overlay used by the desktop search window.
 * Results come from the on-device index (name search works while the model downloads).
 */
export default function SearchOverlay() {
  const { t } = useI18n();
  const [visible, setVisible] = useState(true);

  useEffect(() => {
    applyAppearance(loadAppearance());
    document.documentElement.classList.add("search-overlay");
    document.body.classList.add("search-overlay");

    const desktop = window.floodlightDesktop;
    const unsub = desktop?.onSearchVisibility((value) => {
      setVisible(value);
    });
    return () => {
      document.documentElement.classList.remove("search-overlay");
      document.body.classList.remove("search-overlay");
      unsub?.();
    };
  }, []);

  function hide() {
    setVisible(false);
    window.floodlightDesktop?.hideSearch();
  }

  async function openHit(hit: SearchHit | FileEntry, loc?: number | null) {
    if (loc != null && window.floodlightDesktop?.openAt) {
      await window.floodlightDesktop.openAt(hit.path, loc);
      hide();
      return;
    }
    if ("isDirectory" in hit && hit.isDirectory) {
      window.floodlightDesktop?.revealInMain(hit.path);
      return;
    }
    await getFileSource()?.open(hit.path);
    hide();
  }

  if (!visible) return null;

  return (
    <div
      className="flex h-dvh w-full items-start justify-center bg-transparent px-4 pt-6"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) hide();
      }}
    >
      <div className="w-full max-w-[52rem]">
        <SearchPalette
          overlay
          autoFocus
          onEscape={hide}
          onOpen={(hit, loc) => {
            void openHit(hit, loc);
          }}
          onReveal={(hit) => {
            window.floodlightDesktop?.revealInMain(hit.path);
          }}
        />
        <p className="mt-3 text-center text-[11px] text-white/45">
          {t("overlay.escape")} · Esc
        </p>
      </div>
    </div>
  );
}
