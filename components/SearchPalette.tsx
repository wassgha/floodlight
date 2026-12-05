"use client";

import { useEffect, useMemo, useRef } from "react";
import { Search } from "lucide-react";
import { useI18n } from "./I18nProvider";
import Logo from "./Logo";
import ResultList from "./ResultList";
import SettingsMenu from "./SettingsMenu";
import { filterDemoResults } from "@/lib/demoResults";
import { isElectron } from "@/lib/platform";
import { useShellStore } from "@/lib/store";
import { useWindowChrome } from "@/hooks/useWindowChrome";

export default function SearchPalette() {
  const { t } = useI18n();
  const { draggable, trafficLights } = useWindowChrome();
  const inputRef = useRef<HTMLInputElement>(null);
  const query = useShellStore((s) => s.query);
  const setQuery = useShellStore((s) => s.setQuery);
  const moveSelection = useShellStore((s) => s.moveSelection);
  const setMode = useShellStore((s) => s.setMode);

  const results = useMemo(() => filterDemoResults(query), [query]);
  const shortcut = isElectron
    ? typeof navigator !== "undefined" && /mac/i.test(navigator.platform)
      ? t("search.shortcutMac")
      : t("search.shortcutOther")
    : t("search.shortcutOther");

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "ArrowDown") {
        event.preventDefault();
        moveSelection(1, results.length);
      } else if (event.key === "ArrowUp") {
        event.preventDefault();
        moveSelection(-1, results.length);
      } else if (event.key === "Escape") {
        event.preventDefault();
        if (isElectron) window.floodlightDesktop?.hideWindow();
        else setQuery("");
      } else if (event.key === "Enter") {
        event.preventDefault();
        setMode("workspace");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [moveSelection, results.length, setMode, setQuery]);

  return (
    <div className="flex h-dvh flex-col bg-zinc-50 text-zinc-900 dark:bg-zinc-950 dark:text-zinc-50">
      <header
        className={`flex h-12 shrink-0 items-center gap-3 border-b border-zinc-200/80 px-4 dark:border-zinc-800 ${
          draggable ? "app-drag" : ""
        } ${trafficLights ? "pl-[4.75rem]" : ""}`}
      >
        <Logo size={22} />
        <span className="text-[13px] font-semibold tracking-tight">{t("app.name")}</span>
        <span className="hidden text-[12px] text-zinc-400 sm:inline dark:text-zinc-500">
          {t("search.previewBadge")}
        </span>
        <div className="app-no-drag ml-auto flex items-center gap-1">
          <button
            type="button"
            onClick={() => setMode("workspace")}
            className="rounded-lg px-2.5 py-1 text-[12px] font-medium text-zinc-500 transition hover:bg-zinc-100 hover:text-zinc-800 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
          >
            {t("search.openWorkspace")}
          </button>
          <SettingsMenu />
        </div>
      </header>

      <div className="flex items-center gap-3 border-b border-zinc-200 px-5 py-4 dark:border-zinc-800">
        <Search size={18} className="shrink-0 text-amber-500" />
        <input
          ref={inputRef}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t("search.placeholder")}
          aria-label={t("common.search")}
          className="h-8 w-full bg-transparent text-[17px] outline-none placeholder:text-zinc-400 dark:placeholder:text-zinc-500"
        />
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto scrollbar-thin">
        <ResultList results={results} empty={t("search.noResults")} />
      </div>

      <footer className="flex shrink-0 items-center justify-between border-t border-zinc-200 px-5 py-2.5 text-[11px] text-zinc-400 dark:border-zinc-800 dark:text-zinc-500">
        <span>{t("search.hint")}</span>
        <span className="hidden sm:inline">
          {t("search.shortcutHint", { shortcut })}
        </span>
      </footer>
    </div>
  );
}
