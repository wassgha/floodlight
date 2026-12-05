"use client";

import { Code2, FileText, Film, Image as ImageIcon, Mic } from "lucide-react";
import { useI18n } from "./I18nProvider";
import type { DemoKind, DemoResult } from "@/lib/demoResults";
import { useShellStore } from "@/lib/store";

const KIND_ICON: Record<DemoKind, typeof ImageIcon> = {
  photo: ImageIcon,
  document: FileText,
  audio: Mic,
  video: Film,
  code: Code2,
};

export default function ResultList({
  results,
  empty,
}: {
  results: DemoResult[];
  empty: string;
}) {
  const { t } = useI18n();
  const selectedIndex = useShellStore((s) => s.selectedIndex);
  const setSelectedIndex = useShellStore((s) => s.setSelectedIndex);

  if (results.length === 0) {
    return <p className="px-6 py-10 text-[13px] text-zinc-500">{empty}</p>;
  }

  return (
    <ul className="p-2">
      {results.map((result, index) => {
        const Icon = KIND_ICON[result.kind];
        const selected = index === selectedIndex;
        return (
          <li key={result.id}>
            <button
              type="button"
              onMouseEnter={() => setSelectedIndex(index)}
              className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition ${
                selected
                  ? "bg-amber-50 dark:bg-amber-500/10"
                  : "hover:bg-zinc-100 dark:hover:bg-zinc-900"
              }`}
            >
              <span
                className={`flex h-9 w-9 items-center justify-center rounded-lg ${
                  selected
                    ? "bg-amber-500 text-zinc-950"
                    : "bg-zinc-100 text-zinc-500 dark:bg-zinc-800 dark:text-zinc-400"
                }`}
              >
                <Icon size={16} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[14px] font-medium">
                  {t(result.titleKey)}
                </span>
                <span className="block truncate text-[12px] text-zinc-500">
                  {t(result.kindKey)} · {t(result.metaKey)}
                </span>
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
