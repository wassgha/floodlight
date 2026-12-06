"use client";

import { useEffect } from "react";
import I18nProvider from "@/components/I18nProvider";
import OnboardingWizard from "@/components/OnboardingWizard";
import { applyAppearance, loadAppearance } from "@/lib/theme";

function OnboardBody() {
  useEffect(() => {
    applyAppearance(loadAppearance());
  }, []);

  return (
    <div className="flex h-dvh flex-col bg-zinc-50 text-zinc-900 dark:bg-zinc-950 dark:text-zinc-50">
      <div aria-hidden="true" className="app-drag h-12 shrink-0" />
      <OnboardingWizard standalone
        onDone={() => {
          window.floodlightDesktop?.finishOnboard();
        }}
      />
    </div>
  );
}

export default function OnboardPage() {
  return (
    <I18nProvider>
      <OnboardBody />
    </I18nProvider>
  );
}
