"use client";

import { useEffect, useRef, useState } from "react";
import SearchPalette from "./SearchPalette";
import { getFileSource } from "@/lib/files/source";
import { applyAppearance, loadAppearance } from "@/lib/theme";
import type { FileEntry } from "@/lib/files/types";
import type { SearchContext } from "@/types/floodlight-desktop";
import type { SearchHit } from "@/lib/engine/types";

/**
 * Frameless Spotlight-style overlay used by the desktop search window.
 * Results come from the on-device index (name search works while the model downloads).
 */
export default function SearchOverlay() {
  const [visible, setVisible] = useState(true);
  const [context, setContext] = useState<SearchContext | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  const nativeBackdrop = window.floodlightDesktop?.platform === "darwin";

  useEffect(() => {
    applyAppearance(loadAppearance());
    document.documentElement.classList.add("search-overlay");
    document.body.classList.add("search-overlay");

    const desktop = window.floodlightDesktop;
    let request = 0;
    const refreshContext = () => {
      const id = ++request;
      void (async () => {
        let next: SearchContext = { folder: null, startInFolder: false };
        try {
          next = await desktop?.getSearchContext?.() ?? next;
        } catch {
          // Global search is available while the desktop context reconnects.
        }
        if (id === request) setContext(next);
      })();
    };
    const unsub = desktop?.onSearchVisibility((value) => {
      setVisible(value);
      setContext(null);
      if (value) refreshContext();
      else request++;
    });
    refreshContext();
    return () => {
      request++;
      document.documentElement.classList.remove("search-overlay");
      document.body.classList.remove("search-overlay");
      unsub?.();
    };
  }, []);

  useEffect(() => {
    const element = panel.current;
    if (!nativeBackdrop || !visible || !context || !element) return;
    const resize = () => window.floodlightDesktop?.resizeSearch?.(element.getBoundingClientRect().height);
    const observer = new ResizeObserver(resize);
    observer.observe(element);
    resize();
    return () => observer.disconnect();
  }, [context, nativeBackdrop, visible]);

  function hide() {
    setVisible(false);
    window.floodlightDesktop?.hideSearch();
  }

  async function openHit(hit: SearchHit | FileEntry, loc?: number | null) {
    if (loc != null && hit.kind !== "pdf" && window.floodlightDesktop?.openAt) {
      await window.floodlightDesktop.openAt(hit.path, loc);
      hide();
      return;
    }
    if (hit.kind === "folder") {
      window.floodlightDesktop?.revealInMain(hit.path);
      return;
    }
    await getFileSource()?.open(hit.path, hit.kind === "pdf" ? loc ?? undefined : undefined);
    hide();
  }

  if (!visible || !context) return null;

  return (
    <div className={nativeBackdrop ? "w-full" : "h-dvh w-full"}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !nativeBackdrop) hide();
      }}>
      <div ref={panel} className="w-full">
        <SearchPalette
          overlay
          desktopWindow
          nativeBackdrop={nativeBackdrop}
          autoFocus
          startInFolder={context.startInFolder}
          folderPath={context.folder?.path}
          folderLabel={context.folder?.label}
          onEscape={hide}
          onOpen={(hit, loc) => {
            void openHit(hit, loc);
          }}
          onReveal={(hit) => {
            void getFileSource()?.reveal(hit.path);
            hide();
          }}
        />
      </div>
    </div>
  );
}
