"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowUpRight, CornerDownLeft, Search } from "lucide-react";
import { useI18n } from "./I18nProvider";
import FileKindIcon, { kindTint } from "./FileKindIcon";
import { LogoGlyph } from "./LogoMark";
import { kindLabelKey } from "@/lib/files/kinds";
import { rankMatches } from "@/lib/search/match";
import type { FileEntry } from "@/lib/files/types";
import { modifierSymbol } from "@/lib/keyboard";

export default function SearchPalette({
  items,
  overlay = false,
  autoFocus = false,
  onOpen,
  onReveal,
  onEscape,
}: {
  items: FileEntry[];
  overlay?: boolean;
  autoFocus?: boolean;
  onOpen: (entry: FileEntry) => void;
  onReveal?: (entry: FileEntry) => void;
  onEscape?: () => void;
}) {
  const { t } = useI18n();
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const hits = useMemo(() => rankMatches(items, query, 40), [items, query]);

  useEffect(() => {
    if (!autoFocus) return;
    const id = window.setTimeout(() => inputRef.current?.focus(), 30);
    return () => window.clearTimeout(id);
  }, [autoFocus]);

  const current = hits[active]?.item;

  function submit() {
    if (current) onOpen(current);
  }

  return (
    <div
      className={
        overlay
          ? "flex max-h-[min(32rem,72vh)] w-full max-w-[44rem] flex-col overflow-hidden rounded-2xl border border-white/10 bg-zinc-950/90 shadow-2xl shadow-black/50 ring-1 ring-white/10 backdrop-blur-xl"
          : "flex max-h-[min(28rem,60vh)] w-full flex-col overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-lg shadow-zinc-900/5 dark:border-zinc-800 dark:bg-zinc-900 dark:shadow-black/40"
      }
      role="search"
    >
      <div
        className={`flex items-center gap-3 border-b px-4 ${
          overlay
            ? "border-white/10 text-white"
            : "border-zinc-100 dark:border-zinc-800"
        }`}
      >
        {overlay ? (
          <LogoGlyph size={22} className="text-white/80" />
        ) : (
          <Search size={18} className="text-zinc-400" />
        )}
        <input
          ref={inputRef}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(0);
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setActive((i) => Math.min(hits.length - 1, i + 1));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setActive((i) => Math.max(0, i - 1));
            } else if (e.key === "Enter") {
              e.preventDefault();
              submit();
            } else if (e.key === "Escape") {
              if (query) {
                setQuery("");
              } else {
                onEscape?.();
              }
            } else if (e.key === "Tab" && current && onReveal) {
              e.preventDefault();
              onReveal(current);
            }
          }}
          placeholder={t("search.placeholder")}
          className={`h-14 flex-1 bg-transparent text-[15px] outline-none ${
            overlay
              ? "text-white placeholder:text-white/40"
              : "text-zinc-900 placeholder:text-zinc-400 dark:text-zinc-50 dark:placeholder:text-zinc-500"
          }`}
          aria-label={t("common.search")}
        />
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto scrollbar-thin">
        {query.trim() === "" ? (
          <p
            className={`px-4 py-10 text-center text-[13px] ${
              overlay ? "text-white/45" : "text-zinc-400 dark:text-zinc-500"
            }`}
          >
            {t("search.empty")}
          </p>
        ) : hits.length === 0 ? (
          <p
            className={`px-4 py-10 text-center text-[13px] ${
              overlay ? "text-white/45" : "text-zinc-400 dark:text-zinc-500"
            }`}
          >
            {t("search.noResults")}
          </p>
        ) : (
          <ul role="listbox" aria-label={t("common.search")}>
            {hits.map((hit, i) => {
              const entry = hit.item;
              const selected = i === active;
              return (
                <li key={entry.path}>
                  <button
                    type="button"
                    role="option"
                    aria-selected={selected}
                    onMouseEnter={() => setActive(i)}
                    onClick={() => onOpen(entry)}
                    className={`flex w-full items-center gap-3 px-4 py-2.5 text-left ${
                      selected
                        ? overlay
                          ? "bg-white/10"
                          : "bg-zinc-100 dark:bg-zinc-800"
                        : overlay
                          ? "hover:bg-white/5"
                          : "hover:bg-zinc-50 dark:hover:bg-zinc-800/60"
                    }`}
                  >
                    <span className={kindTint(entry.kind)}>
                      <FileKindIcon kind={entry.kind} size={18} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span
                        className={`block truncate text-[13px] font-medium ${
                          overlay ? "text-white" : "text-zinc-800 dark:text-zinc-100"
                        }`}
                      >
                        {entry.name}
                      </span>
                      <span
                        className={`block truncate text-[11px] ${
                          overlay ? "text-white/40" : "text-zinc-400 dark:text-zinc-500"
                        }`}
                      >
                        {entry.path}
                      </span>
                    </span>
                    <span
                      className={`shrink-0 text-[11px] ${
                        overlay ? "text-white/35" : "text-zinc-400 dark:text-zinc-500"
                      }`}
                    >
                      {t(kindLabelKey(entry.kind))}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <div
        className={`flex items-center justify-between gap-3 border-t px-4 py-2 text-[11px] ${
          overlay
            ? "border-white/10 text-white/40"
            : "border-zinc-100 text-zinc-400 dark:border-zinc-800 dark:text-zinc-500"
        }`}
      >
        <p className="truncate">{t("search.hint")}</p>
        <p className="hidden shrink-0 items-center gap-3 sm:flex">
          <span className="inline-flex items-center gap-1">
            <CornerDownLeft size={11} /> {t("search.toOpen")}
          </span>
          {onReveal ? (
            <span className="inline-flex items-center gap-1">
              <ArrowUpRight size={11} /> {t("search.showInFolder")}
            </span>
          ) : null}
          <span>
            {t("search.shortcutHint", { mod: modifierSymbol() })}
          </span>
        </p>
      </div>
    </div>
  );
}
