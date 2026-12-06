"use client";

import { useI18n } from "./I18nProvider";
import { modifierSymbol } from "@/lib/keyboard";

export default function SearchShortcut({ className = "" }: { className?: string }) {
  const { t } = useI18n();
  const modifier = modifierSymbol();
  return (
    <span className={`inline-flex shrink-0 items-center gap-0.5 ${className}`}
      role="img" aria-label={t("search.shortcutHint", { mod: modifier })}>
      {[modifier, "⇧", "␣"].map((key) => (
        <kbd key={key} aria-hidden="true"
          className="inline-flex h-4 min-w-4 items-center justify-center rounded border border-current/25 px-0.5 font-sans text-[10px] leading-none">
          {key}
        </kbd>
      ))}
    </span>
  );
}
