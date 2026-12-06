"use client";

import I18nProvider, { useI18n } from "@/components/I18nProvider";
import { LogoGlyph } from "@/components/LogoMark";
import SettingsPanel from "@/components/SettingsPanel";

function SettingsBody() {
  const { t } = useI18n();

  return (
    <div className="grid h-dvh grid-rows-[3rem_minmax(0,1fr)] overflow-hidden bg-zinc-50 text-zinc-900 dark:bg-zinc-950 dark:text-zinc-50">
      <header className="settings-titlebar flex min-h-0 items-center gap-2 border-b border-zinc-200/80 bg-white px-3 dark:border-zinc-800 dark:bg-zinc-950">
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
