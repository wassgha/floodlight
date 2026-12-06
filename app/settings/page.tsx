"use client";

import { useEffect } from "react";
import I18nProvider, { useI18n } from "@/components/I18nProvider";
import { LogoGlyph } from "@/components/LogoMark";
import { useWindowChrome } from "@/hooks/useWindowChrome";
import SettingsPanel from "@/components/SettingsPanel";
import { applyAppearance, loadAppearance } from "@/lib/theme";

function SettingsBody() {
  const { t } = useI18n();
  const chrome = useWindowChrome();
  useEffect(() => {
    applyAppearance(loadAppearance());
  }, []);

  return (
    <div className="flex h-dvh flex-col bg-zinc-50 text-zinc-900 dark:bg-zinc-950 dark:text-zinc-50">
      <header className={`flex h-12 shrink-0 items-center gap-2 border-b border-zinc-200/80 bg-white px-3 dark:border-zinc-800 dark:bg-zinc-950 ${
        chrome.draggable ? "app-drag" : ""
      } ${chrome.trafficLights ? "pl-[5.875rem]" : ""}`}>
        <LogoGlyph size={18} className="shrink-0 text-zinc-800 dark:text-zinc-100" />
        <h1 className="text-[13px] font-semibold">{t("common.settings")}</h1>
      </header>
      <main className="min-h-0 flex-1 overflow-y-auto">
        <SettingsPanel variant="page" />
      </main>
    </div>
  );
}

export default function SettingsPage() {
  return (
    <I18nProvider>
      <SettingsBody />
    </I18nProvider>
  );
}
