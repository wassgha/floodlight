"use client";

import { useEffect, useLayoutEffect, useRef } from "react";
import I18nProvider from "@/components/I18nProvider";
import OnboardingWizard from "@/components/OnboardingWizard";
import { applyAppearance, loadAppearance } from "@/lib/theme";

function OnboardBody() {
  const panel = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = panel.current;
    const resize = window.floodlightDesktop?.resizeOnboarding;
    if (!element || !resize) return;
    const measure = () => resize(Math.ceil(element.getBoundingClientRect().height));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    applyAppearance(loadAppearance());
  }, []);

  return (
    <div className="h-dvh overflow-y-auto bg-zinc-50 text-zinc-900 dark:bg-zinc-950 dark:text-zinc-50">
      <div ref={panel}>
      <div aria-hidden="true" className="app-drag h-12 shrink-0" />
      <OnboardingWizard standalone
        onDone={() => {
          window.floodlightDesktop?.finishOnboard();
        }}
      />
      </div>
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
