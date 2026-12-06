"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowUpRight, CornerDownLeft, Search, X } from "lucide-react";
import { useI18n } from "./I18nProvider";
import FilePreview from "./FilePreview";
import { LogoGlyph } from "./LogoMark";
import { formatBytes, kindLabelKey } from "@/lib/files/kinds";
import { rankMatches } from "@/lib/search/match";
import { indexClient } from "@/lib/index/client";
import { useIndexStatus } from "@/lib/index/use-index";
import { formatTime } from "@/lib/search/format";
import { trackEvent } from "@/lib/telemetry";
import type { ModelProgress, SearchHit } from "@/lib/engine/types";
import type { FileEntry } from "@/lib/files/types";
import type { FileKind } from "@/lib/index/types";
import type { Translate } from "@/lib/i18n";
import { modifierSymbol } from "@/lib/keyboard";

const GROUP_ORDER: FileKind[] = [
  "video",
  "screenshot",
  "image",
  "pdf",
  "doc",
  "audio",
  "other",
];

const GROUP_KEY: Record<string, "search.group.video" | "search.group.screenshots" | "search.group.images" | "search.group.pdfs" | "search.group.documents" | "search.group.audio" | "search.group.other"> = {
  video: "search.group.video",
  screenshot: "search.group.screenshots",
  image: "search.group.images",
  pdf: "search.group.pdfs",
  doc: "search.group.documents",
  audio: "search.group.audio",
};

function searchHint(model: ModelProgress, t: Translate): string {
  if (model.visual) return t("search.hintReady");
  if (model.status === "ready") return t("search.hintName");
  return t("search.hint");
}

export default function SearchPalette({
  items = [],
  overlay = false,
  autoFocus = false,
  folderPath = null,
  folderLabel = null,
  onOpen,
  onReveal,
  onEscape,
}: {
  items?: FileEntry[];
  overlay?: boolean;
  autoFocus?: boolean;
  folderPath?: string | null;
  folderLabel?: string | null;
  onOpen: (hit: SearchHit | FileEntry, loc?: number | null) => void;
  onReveal?: (hit: SearchHit | FileEntry) => void;
  onEscape?: () => void;
}) {
  const { t } = useI18n();
  const index = useIndexStatus();
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [searching, setSearching] = useState(false);
  const [ignoredFolder, setIgnoredFolder] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const requestId = useRef(0);
  const pathPrefix = folderPath && ignoredFolder !== folderPath ? folderPath : null;
  const scopeLabel = pathPrefix ? folderLabel || folderPath : null;

  useEffect(() => {
    if (!autoFocus) return;
    const id = window.setTimeout(() => inputRef.current?.focus(), 30);
    return () => window.clearTimeout(id);
  }, [autoFocus]);

  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed) return;
    const id = ++requestId.current;
    const timer = window.setTimeout(() => {
      void (async () => {
        setSearching(true);
        let next: SearchHit[] = [];
        try {
          next = await indexClient.search(trimmed, {
            limit: 40,
            pathPrefix,
          });
        } catch {
          next = [];
        }
        if (id !== requestId.current) return;
        if (next.length === 0 && items.length > 0 && pathPrefix) {
          next = rankMatches(items, trimmed, 40).map((h) => ({
            fileId: 0,
            path: h.item.path,
            name: h.item.name,
            kind: h.item.kind,
            size: h.item.size,
            mtime: h.item.mtime,
            score: h.score,
            loc: null,
            locEnd: null,
            excerpt: null,
            segmentKind: "name" as const,
            modality: "none" as const,
            matchLabel: null,
          }));
        }
        setHits(next);
        setSearching(false);
        setActive(0);
        trackEvent("search_performed", { results: next.length });
      })();
    }, 120);
    return () => window.clearTimeout(timer);
  }, [query, items, pathPrefix]);

  const groups = useMemo(() => {
    const map = new Map<FileKind, SearchHit[]>();
    for (const hit of hits) {
      const key = GROUP_ORDER.includes(hit.kind) ? hit.kind : "other";
      const list = map.get(key) ?? [];
      list.push(hit);
      map.set(key, list);
    }
    const preferred = hits[0]?.kind;
    const order =
      preferred && GROUP_ORDER.includes(preferred)
        ? [preferred, ...GROUP_ORDER.filter((k) => k !== preferred)]
        : GROUP_ORDER;
    return order.filter((k) => map.has(k)).map((k) => ({
      kind: k,
      hits: map.get(k)!,
    }));
  }, [hits]);
  const flat = useMemo(() => groups.flatMap((group) => group.hits), [groups]);
  const current = flat[active] ?? hits[active];

  function submit(openAt = false) {
    if (!current) return;
    onOpen(current, openAt ? current.loc : null);
  }

  const panel = overlay
    ? "flex max-h-[min(36rem,78vh)] w-full max-w-[52rem] flex-col overflow-hidden rounded-2xl border border-white/10 bg-zinc-950/92 shadow-2xl shadow-black/50 ring-1 ring-white/10 backdrop-blur-xl"
    : "flex max-h-[min(32rem,70vh)] w-full flex-col overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-lg shadow-zinc-900/5 dark:border-zinc-800 dark:bg-zinc-900 dark:shadow-black/40";

  return (
    <div className={panel} role="search">
      <div
        className={`flex items-center gap-3 border-b px-4 ${
          overlay ? "border-white/10 text-white" : "border-zinc-100 dark:border-zinc-800"
        }`}
      >
        {overlay ? (
          <LogoGlyph size={22} className="text-white/80" />
        ) : (
          <Search size={18} className="text-zinc-400" />
        )}
        <input
          ref={inputRef}
          data-testid="search-input"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(0);
            if (!e.target.value.trim()) {
              setHits([]);
              setSearching(false);
            }
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setActive((i) => Math.min(flat.length - 1, i + 1));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setActive((i) => Math.max(0, i - 1));
            } else if (e.key === "Enter") {
              e.preventDefault();
              submit(e.shiftKey);
            } else if (e.key === "Escape") {
              if (query) {
                setQuery("");
                setHits([]);
                setSearching(false);
              } else onEscape?.();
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
        {scopeLabel ? (
          <button
            type="button"
            onClick={() => setIgnoredFolder(folderPath)}
            title={t("search.clearFolder")}
            className={`mr-1 flex max-w-[10rem] items-center gap-1 rounded-full px-2 py-0.5 text-[11px] ${
              overlay
                ? "bg-white/10 text-white/80 hover:bg-white/15"
                : "bg-zinc-100 text-zinc-600 hover:bg-zinc-200 dark:bg-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-700"
            }`}
          >
            <span className="truncate">{t("search.inFolder", { folder: scopeLabel })}</span>
            <X size={11} className="shrink-0 opacity-70" />
          </button>
        ) : (
          <span
            className={`mr-2 shrink-0 text-[11px] ${
              overlay ? "text-white/40" : "text-zinc-400"
            }`}
          >
            {t("search.everywhere")}
          </span>
        )}
      </div>

      <div className="flex min-h-0 flex-1">
        <div className="min-h-0 min-w-0 flex-1 overflow-y-auto scrollbar-thin">
          {query.trim() === "" ? (
            <p
              className={`px-4 py-10 text-center text-[13px] ${
                overlay ? "text-white/45" : "text-zinc-400 dark:text-zinc-500"
              }`}
            >
              {t("search.empty")}
            </p>
          ) : hits.length === 0 && !searching ? (
            <p
              className={`px-4 py-10 text-center text-[13px] ${
                overlay ? "text-white/45" : "text-zinc-400 dark:text-zinc-500"
              }`}
            >
              {t("search.noResults")}
            </p>
          ) : (
            groups.map((group) => (
              <div key={group.kind}>
                <p
                  className={`px-4 pt-3 pb-1 text-[10px] font-medium tracking-wide uppercase ${
                    overlay ? "text-white/35" : "text-zinc-400"
                  }`}
                >
                  {t(GROUP_KEY[group.kind] ?? "search.group.other")}
                </p>
                <ul role="listbox" aria-label={t("common.search")}>
                  {group.hits.map((hit) => {
                    const i = flat.indexOf(hit);
                    const selected = i === active;
                    return (
                      <li key={`${hit.path}:${hit.loc ?? ""}:${i}`}>
                        <button
                          type="button"
                          role="option"
                          data-testid="search-hit"
                          data-path={hit.path}
                          aria-selected={selected}
                          onMouseEnter={() => setActive(i)}
                          onClick={() => onOpen(hit, hit.loc)}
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
                          <FilePreview
                            path={hit.path}
                            kind={hit.kind}
                            size={18}
                            className="h-9 w-9 shrink-0 rounded-md object-cover"
                          />
                          <span className="min-w-0 flex-1">
                            <span
                              className={`block truncate text-[13px] font-medium ${
                                overlay ? "text-white" : "text-zinc-800 dark:text-zinc-100"
                              }`}
                            >
                              {hit.name}
                            </span>
                            <span
                              className={`block truncate text-[11px] ${
                                overlay ? "text-white/40" : "text-zinc-400 dark:text-zinc-500"
                              }`}
                            >
                              {hit.matchLabel ?? hit.path}
                            </span>
                          </span>
                          <span
                            className={`shrink-0 text-[11px] ${
                              overlay ? "text-white/35" : "text-zinc-400 dark:text-zinc-500"
                            }`}
                          >
                            {t(kindLabelKey(hit.kind))}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))
          )}
        </div>

        {current ? (
          <aside
            className={`hidden w-[16.5rem] shrink-0 flex-col border-l p-4 sm:flex ${
              overlay
                ? "border-white/10 text-white"
                : "border-zinc-100 dark:border-zinc-800"
            }`}
          >
            <span className="mb-3 block">
              <FilePreview
                path={current.path}
                kind={current.kind}
                size={36}
                className="h-28 w-full rounded-lg object-cover"
              />
            </span>
            <p className={`truncate text-[13px] font-medium ${overlay ? "text-white" : ""}`}>
              {current.name}
            </p>
            <p
              className={`mt-1 line-clamp-3 text-[11px] leading-snug ${
                overlay ? "text-white/45" : "text-zinc-500"
              }`}
            >
              {current.path}
            </p>
            <p
              className={`mt-3 text-[11px] ${overlay ? "text-white/45" : "text-zinc-500"}`}
            >
              {current.size != null ? formatBytes(current.size) : "—"}
              {current.mtime
                ? ` · ${new Date(current.mtime).toLocaleDateString()}`
                : ""}
            </p>
            {current.matchLabel ? (
              <p
                className={`mt-2 text-[12px] ${overlay ? "text-white/70" : "text-zinc-600 dark:text-zinc-300"}`}
              >
                {current.matchLabel}
              </p>
            ) : current.loc != null ? (
              <p
                className={`mt-2 text-[12px] ${overlay ? "text-white/70" : "text-zinc-600 dark:text-zinc-300"}`}
              >
                {t("search.matchesFrame", { time: formatTime(current.loc) })}
              </p>
            ) : null}
            {current.excerpt ? (
              <p
                className={`mt-2 line-clamp-4 text-[11px] ${
                  overlay ? "text-white/40" : "text-zinc-400"
                }`}
              >
                {current.excerpt}
              </p>
            ) : null}
            <div className="mt-auto flex flex-col gap-1.5 pt-4">
              <button
                type="button"
                onClick={() => onOpen(current)}
                className={`rounded-lg px-3 py-1.5 text-left text-[12px] font-medium ${
                  overlay
                    ? "bg-white/10 text-white hover:bg-white/15"
                    : "bg-zinc-100 hover:bg-zinc-200 dark:bg-zinc-800 dark:hover:bg-zinc-700"
                }`}
              >
                {t("search.openFile")}
              </button>
              {current.loc != null ? (
                <button
                  type="button"
                  onClick={() => onOpen(current, current.loc)}
                  className={`rounded-lg px-3 py-1.5 text-left text-[12px] ${
                    overlay
                      ? "text-white/80 hover:bg-white/10"
                      : "text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800"
                  }`}
                >
                  {t("search.openAt")}
                </button>
              ) : null}
              {onReveal ? (
                <button
                  type="button"
                  onClick={() => onReveal(current)}
                  className={`rounded-lg px-3 py-1.5 text-left text-[12px] ${
                    overlay
                      ? "text-white/80 hover:bg-white/10"
                      : "text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800"
                  }`}
                >
                  {t("search.showInFolder")}
                </button>
              ) : null}
            </div>
          </aside>
        ) : null}
      </div>

      <div
        className={`flex items-center justify-between gap-3 border-t px-4 py-2 text-[11px] ${
          overlay
            ? "border-white/10 text-white/40"
            : "border-zinc-100 text-zinc-400 dark:border-zinc-800 dark:text-zinc-500"
        }`}
      >
        <p className="truncate">{searchHint(index.model, t)}</p>
        <p className="hidden shrink-0 items-center gap-3 sm:flex">
          <span className="inline-flex items-center gap-1">
            <CornerDownLeft size={11} /> {t("search.toOpen")}
          </span>
          {onReveal ? (
            <span className="inline-flex items-center gap-1">
              <ArrowUpRight size={11} /> {t("search.showInFolder")}
            </span>
          ) : null}
          <span>{t("search.shortcutHint", { mod: modifierSymbol() })}</span>
        </p>
      </div>
    </div>
  );
}
