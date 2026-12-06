"use client";

import { useEffect } from "react";
import I18nProvider from "@/components/I18nProvider";
import SettingsPanel from "@/components/SettingsPanel";
import { applyAppearance, loadAppearance } from "@/lib/theme";

function SettingsBody() {
  useEffect(() => {
    applyAppearance(loadAppearance());
  }, []);

  return (
    <div className="min-h-dvh bg-white text-zinc-900 dark:bg-zinc-950 dark:text-zinc-50">
      <SettingsPanel variant="page" />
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
