"use client";

import { useEffect, useState } from "react";
import SearchPalette from "./SearchPalette";
import { useI18n } from "./I18nProvider";
import { getFileSource } from "@/lib/files/source";
import type { FileEntry } from "@/lib/files/types";
import { loadRecentFolders } from "@/lib/files/recents";
import { applyAppearance, loadAppearance } from "@/lib/theme";

/**
 * Frameless Spotlight-style overlay used by the desktop search window.
 * Collects entries from recent folders (and home) so typing has something
 * to match against until the visual index exists.
 */
export default function SearchOverlay() {
  const { t } = useI18n();
  const [items, setItems] = useState<FileEntry[]>([]);
  const [visible, setVisible] = useState(true);

  useEffect(() => {
    applyAppearance(loadAppearance());
    document.documentElement.classList.add("search-overlay");
    document.body.classList.add("search-overlay");

    async function loadItems() {
      const source = getFileSource();
      if (!source) return;
      const folders = loadRecentFolders().map((r) => r.id);
      const home = await source.special("home");
      if (home.ok && !folders.includes(home.path)) folders.unshift(home.path);
      const collected: FileEntry[] = [];
      const seen = new Set<string>();
      for (const folder of folders.slice(0, 8)) {
        const listed = await source.list(folder);
        if (!listed.ok) continue;
        for (const entry of listed.entries) {
          if (seen.has(entry.path)) continue;
          seen.add(entry.path);
          collected.push(entry);
        }
      }
      setItems(collected);
    }

    const desktop = window.floodlightDesktop;
    const unsub = desktop?.onSearchVisibility((value) => {
      setVisible(value);
      if (value) void loadItems();
    });
    void loadItems();
    return () => {
      document.documentElement.classList.remove("search-overlay");
      document.body.classList.remove("search-overlay");
      unsub?.();
    };
  }, []);

  function hide() {
    window.floodlightDesktop?.hideSearch();
  }

  if (!visible) return null;

  return (
    <div
      className="flex h-dvh w-full items-start justify-center bg-transparent px-4 pt-6"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) hide();
      }}
    >
      <div className="w-full max-w-[44rem]">
        <SearchPalette
          items={items}
          overlay
          autoFocus
          onEscape={hide}
          onOpen={(entry) => {
            if (entry.isDirectory) {
              window.floodlightDesktop?.revealInMain(entry.path);
            } else {
              void getFileSource()?.open(entry.path);
              hide();
            }
          }}
          onReveal={(entry) => {
            window.floodlightDesktop?.revealInMain(
              entry.isDirectory ? entry.path : entry.path
            );
          }}
        />
        <p className="mt-3 text-center text-[11px] text-white/45">
          {t("overlay.escape")} · Esc
        </p>
      </div>
    </div>
  );
}
