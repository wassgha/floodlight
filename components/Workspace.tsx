"use client";

import { useMemo } from "react";
import { FolderPlus, Search, Tag } from "lucide-react";
import { useI18n } from "./I18nProvider";
import Logo from "./Logo";
import ResultList from "./ResultList";
import SettingsMenu from "./SettingsMenu";
import DesktopAppBanner from "./DesktopAppBanner";
import { filterDemoResults } from "@/lib/demoResults";
import { isElectron } from "@/lib/platform";
import { useShellStore } from "@/lib/store";
import { useWindowChrome } from "@/hooks/useWindowChrome";

export default function Workspace() {
  const { t } = useI18n();
  const { draggable, trafficLights } = useWindowChrome();
  const setMode = useShellStore((s) => s.setMode);
  const query = useShellStore((s) => s.query);
  const setQuery = useShellStore((s) => s.setQuery);
  const results = useMemo(() => filterDemoResults(query), [query]);
  const searching = query.trim().length > 0;

  return (
    <div className="flex h-dvh flex-col bg-zinc-50 text-zinc-900 dark:bg-zinc-950 dark:text-zinc-50">
      <DesktopAppBanner />
      <header
        className={`flex h-12 shrink-0 items-center gap-3 border-b border-zinc-200/80 px-4 dark:border-zinc-800 ${
          draggable ? "app-drag" : ""
        } ${trafficLights ? "pl-[4.75rem]" : ""}`}
      >
        <Logo size={22} />
        <span className="hidden text-[13px] font-semibold tracking-tight sm:inline">
          {t("app.name")}
        </span>
        <div className="app-no-drag mx-auto min-w-0 max-w-xl flex-1">
          <label className="flex h-8 items-center gap-2 rounded-lg bg-zinc-100 px-3 dark:bg-zinc-900">
            <Search size={14} className="shrink-0 text-amber-500" />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t("workspace.search")}
              aria-label={t("common.search")}
              className="h-full w-full bg-transparent text-[13px] outline-none placeholder:text-zinc-400"
            />
          </label>
        </div>
        <div className="app-no-drag ml-auto flex items-center gap-1">
          {isElectron && (
            <button
              type="button"
              onClick={() => setMode("search")}
              className="rounded-lg px-2.5 py-1 text-[12px] font-medium text-zinc-500 transition hover:bg-zinc-100 hover:text-zinc-800 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
            >
              {t("common.search")}
            </button>
          )}
          <SettingsMenu />
        </div>
      </header>

      <div className="flex min-h-0 flex-1">
        <aside className="hidden w-56 shrink-0 border-r border-zinc-200 bg-white px-3 py-4 dark:border-zinc-800 dark:bg-zinc-950 md:block">
          <p className="px-2 text-[11px] font-medium tracking-wide text-zinc-400">
            {t("workspace.library")}
          </p>
          <nav className="mt-2 space-y-0.5 text-[13px]">
            <div className="flex items-center gap-2 rounded-lg bg-amber-50 px-2 py-1.5 font-medium text-zinc-800 dark:bg-amber-500/10 dark:text-zinc-100">
              <Search size={14} className="text-amber-500" />
              {t("common.search")}
            </div>
            <div className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-zinc-500">
              <FolderPlus size={14} />
              {t("workspace.folders")}
            </div>
            <div className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-zinc-500">
              <Tag size={14} />
              {t("workspace.tags")}
            </div>
          </nav>
          <p className="mt-6 px-2 text-[11px] text-zinc-400">{t("index.statusIdle")}</p>
        </aside>

        <main className="min-w-0 flex-1 overflow-y-auto scrollbar-thin">
          {searching ? (
            <div className="mx-auto max-w-2xl py-4">
              <ResultList results={results} empty={t("search.noResults")} />
            </div>
          ) : (
            <div className="flex min-h-full items-center justify-center p-8">
              <div className="max-w-md text-center">
                <Logo size={56} className="mx-auto" />
                <h1 className="mt-5 text-[22px] font-semibold tracking-tight">
                  {t("workspace.emptyTitle")}
                </h1>
                <p className="mt-3 text-[14px] leading-relaxed text-zinc-500">
                  {t("workspace.emptyBody")}
                </p>
                <p className="mt-6 text-[12px] font-medium uppercase tracking-wide text-amber-600 dark:text-amber-400">
                  {t("workspace.comingSoon")}
                </p>
              </div>
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
