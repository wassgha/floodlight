"use client";

import DesktopAppBanner from "./DesktopAppBanner";
import { isElectron } from "@/lib/platform";

import { useEffect, useRef, useState } from "react";
import { ChevronDown, CornerDownLeft, FolderOpen, Search, X } from "lucide-react";
import { useI18n } from "./I18nProvider";
import FilePreview from "./FilePreview";
import { LogoGlyph } from "./LogoMark";
import { getFileSource } from "@/lib/files/source";
import { formatBytes, kindLabelKey } from "@/lib/files/kinds";
import { rankMatches } from "@/lib/search/match";
import { indexClient } from "@/lib/index/client";
import { useIndexStatus } from "@/lib/index/use-index";
import { formatTime } from "@/lib/search/format";
import { trackEvent } from "@/lib/telemetry";
import type { SearchHit } from "@/lib/engine/types";
import type { FileEntry } from "@/lib/files/types";
import { useAppearance } from "@/hooks/useAppearance";
import { useDisplayPath } from "@/hooks/useDisplayPath";

const EMPTY_ITEMS: FileEntry[] = [];
const EMPTY_HITS: SearchHit[] = [];

function openLocation(hit: SearchHit): number | null {
  return hit.kind === "pdf" || hit.kind === "video" || hit.kind === "audio" ? hit.loc : null;
}

function parentPath(path: string): string {
  const separator = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  if (separator < 0) return "";
  if (separator === 0 || (separator === 2 && path[1] === ":")) return path.slice(0, separator + 1);
  return path.slice(0, separator);
}

export default function SearchPalette({
  items = EMPTY_ITEMS,
  overlay = false,
  nativeBackdrop = false,
  desktopWindow = false,
  startInFolder = true,
  autoFocus = false,
  folderPath = null,
  folderLabel = null,
  onOpen,
  onReveal,
  onEscape,
}: {
  items?: FileEntry[];
  overlay?: boolean;
  nativeBackdrop?: boolean;
  desktopWindow?: boolean;
  startInFolder?: boolean;
  autoFocus?: boolean;
  folderPath?: string | null;
  folderLabel?: string | null;
  onOpen: (hit: SearchHit | FileEntry, loc?: number | null) => void;
  onReveal?: (hit: SearchHit | FileEntry) => void;
  onEscape?: () => void;
}) {
  const { t } = useI18n();
  const { dark } = useAppearance();
  const darkOverlay = overlay && dark;
  const displayPath = useDisplayPath();
  const index = useIndexStatus();
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [navigating, setNavigating] = useState(false);
  const [glance, setGlance] = useState<SearchHit | null>(null);
  const [result, setResult] = useState<{
    query: string;
    pathPrefix: string | null;
    hits: SearchHit[];
  } | null>(null);
  const [folderOnly, setFolderOnly] = useState(startInFolder);
  const inputRef = useRef<HTMLInputElement>(null);
  const pendingSearch = useRef<Promise<SearchHit[]> | null>(null);
  const itemsRef = useRef(items);
  const pathPrefix = folderOnly ? folderPath : null;
  const trimmed = query.trim();
  const matchingResult = result?.query === trimmed && result.pathPrefix === pathPrefix ? result : null;
  const searching = Boolean(trimmed && !matchingResult);
  const hits = matchingResult?.hits ?? EMPTY_HITS;

  useEffect(() => {
    itemsRef.current = items;
  }, [items]);

  useEffect(() => {
    if (!autoFocus) return;
    const id = window.setTimeout(() => inputRef.current?.focus(), 30);
    return () => window.clearTimeout(id);
  }, [autoFocus]);

  useEffect(() => {
    if (!trimmed) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void (async () => {
        // Let the running query finish, then skip any input that changed while waiting.
        if (pendingSearch.current) await pendingSearch.current;
        if (cancelled) return;
        const request = indexClient.search(trimmed, { limit: 40, pathPrefix }).catch(() => []);
        pendingSearch.current = request;
        let next = await request;
        if (pendingSearch.current === request) pendingSearch.current = null;
        if (cancelled) return;
        if (next.length === 0 && pathPrefix) {
          let listed = itemsRef.current;
          if (desktopWindow) {
            const folder = await getFileSource()?.list(pathPrefix).catch(() => null);
            if (cancelled) return;
            if (folder?.ok) listed = folder.entries;
          }
          next = rankMatches(listed, trimmed, 40).map((h) => ({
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
        setResult({ query: trimmed, pathPrefix, hits: next });
        setActive((i) => Math.min(i, Math.max(0, next.length - 1)));
        trackEvent("search_performed", { results: next.length });
      })();
    }, 75);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [desktopWindow, trimmed, pathPrefix]);

  const revealLabel = typeof window !== "undefined" && window.floodlightDesktop?.platform === "darwin"
    ? t("search.showInFinder") : t("search.showInFolder");
  const current = hits[active];
  const currentLocation = current ? openLocation(current) : null;

  function submit(openAt = false) {
    if (!current) return;
    onOpen(current, openAt ? currentLocation : null);
  }

  const backdrop = nativeBackdrop
    ? dark ? "bg-zinc-950/75" : "bg-white/80"
    : "bg-white dark:bg-zinc-950";
  const desktopHeight = nativeBackdrop
    ? glance ? "h-[26rem]" : "max-h-[26rem]"
    : "max-h-dvh rounded-xl";
  const panel = desktopWindow
    ? `flex w-full flex-col overflow-hidden ${desktopHeight} ${backdrop}`
    : `flex max-h-[min(26rem,76vh)] w-full flex-col overflow-hidden rounded-2xl border border-zinc-200 shadow-xl dark:border-zinc-800 ${backdrop}`;
  const status = searching ? t("common.loading")
    : index.model.status === "downloading" ? t("index.modelBusy")
    : index.model.status === "loading" ? t("index.modelLoad")
    : t("search.hintReady");
  const currentDirectory = current ? parentPath(current.path) : "";
  return (
    <div className={panel} role="search">
      <div
        className={`flex shrink-0 items-center gap-3 border-b px-4 ${
          darkOverlay ? "border-white/10 text-white" : "border-zinc-100 dark:border-zinc-800"
        }`}
      >
        {overlay ? (
          <LogoGlyph size={20} className="text-zinc-700 dark:text-white/80" />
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
            setNavigating(false);
            if (e.target.value.trim() !== trimmed) setResult(null);
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setNavigating(hits.length > 0);
              setActive((i) => Math.min(Math.max(0, hits.length - 1), i + 1));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setNavigating(hits.length > 0);
              setActive((i) => Math.max(0, i - 1));
            } else if (e.key === " " && current && navigating) {
              e.preventDefault();
              if (!e.repeat) setGlance(current);
            } else if (e.key === "Enter") {
              e.preventDefault();
              submit(e.shiftKey);
            } else if (e.key === "Escape") {
              if (query) {
                setQuery("");
                setActive(0);
                setNavigating(false);
                setResult(null);
              } else onEscape?.();
            }
          }}
          placeholder={t("search.placeholder")}
          className={`h-12 min-w-0 flex-1 bg-transparent text-[15px] outline-none ${
            darkOverlay
              ? "text-white placeholder:text-white/40"
              : "text-zinc-900 placeholder:text-zinc-400 dark:text-zinc-50 dark:placeholder:text-zinc-500"
          }`}
          aria-label={t("common.search")}
        />
        {folderPath ? (
          <label className="relative min-w-0 max-w-[45%] shrink-0">
            <select
              aria-label={t("search.scope")}
              value={pathPrefix ? "folder" : "all"}
              onChange={(event) => {
                setFolderOnly(event.target.value === "folder");
                setActive(0);
                setNavigating(false);
                setResult(null);
                inputRef.current?.focus();
              }}
              className={`block w-full appearance-none truncate rounded-md py-1 pl-2 pr-6 text-[11px] ${
                darkOverlay ? "bg-zinc-800 text-zinc-100" : "bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-200"
              }`}
            >
              <option value="all">{t("search.everywhere")}</option>
              <option value="folder">{t("search.inFolder", { folder: folderLabel || folderPath })}</option>
            </select>
            <ChevronDown size={12} aria-hidden="true" className="pointer-events-none absolute right-1.5 top-1/2 -translate-y-1/2 opacity-70" />
          </label>
        ) : (
          <span className={`mr-2 shrink-0 text-[11px] ${darkOverlay ? "text-white/50" : "text-zinc-500"}`}>
            {t("search.everywhere")}
          </span>
        )}
      </div>

      {trimmed ? (
        <div className="flex min-h-0 flex-1">
          <div className="min-h-0 min-w-0 flex-1 overflow-y-auto scrollbar-thin">
            {searching ? (
              <div role="status" className={`motion-safe:animate-pulse ${
                darkOverlay ? "text-white/10" : "text-zinc-200 dark:text-zinc-800"
              }`}>
                <span className="sr-only">{t("common.loading")}</span>
                {[0, 1, 2].map((row) => (
                  <div key={row} aria-hidden="true" className="flex items-center gap-3 px-4 py-2.5">
                    <span className="size-9 shrink-0 rounded-md bg-current" />
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="h-3 w-2/5 rounded bg-current" />
                      <div className="h-2.5 w-3/5 rounded bg-current opacity-70" />
                    </div>
                  </div>
                ))}
              </div>
            ) : hits.length === 0 ? (
              <p
                className={`px-4 py-4 text-center text-[13px] ${
                  darkOverlay ? "text-zinc-300" : "text-zinc-600 dark:text-zinc-300"
                }`}
              >
                {t("search.noResults")}
              </p>
            ) : (
              <ul aria-label={t("common.search")}>
                {hits.map((hit, i) => {
                  const selected = i === active;
                  const directory = parentPath(hit.path);
                  return (
                    <li key={`${hit.path}:${hit.loc ?? ""}:${i}`}
                      onMouseEnter={() => setActive(i)}
                      className={`mx-2 my-0.5 flex items-center rounded-lg ${
                        selected ? darkOverlay ? "bg-white/15" : "bg-zinc-100 dark:bg-zinc-800" : ""
                      }`}>
                      <button
                        type="button"
                        data-testid="search-hit"
                        data-path={hit.path}
                        aria-current={selected ? "true" : undefined}
                        onFocus={() => setActive(i)}
                        onKeyDown={(event) => {
                          if (event.key !== " ") return;
                          event.preventDefault();
                          if (!event.repeat) setGlance(hit);
                        }}
                        onClick={() => onOpen(hit, openLocation(hit))}
                        className="flex min-w-0 flex-1 items-center gap-3 rounded-lg px-2 py-2.5 text-left"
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
                              darkOverlay ? "text-white" : "text-zinc-800 dark:text-zinc-100"
                            }`}
                          >
                            {hit.name}
                          </span>
                          <span
                            title={directory}
                            className={`block truncate text-[11px] ${
                              darkOverlay ? "text-zinc-300" : "text-zinc-600 dark:text-zinc-300"
                            }`}
                          >
                            {hit.matchLabel ?? displayPath(directory)}
                          </span>
                        </span>
                        <span
                          className={`shrink-0 text-[11px] ${
                            darkOverlay ? "text-zinc-300" : "text-zinc-600 dark:text-zinc-300"
                          }`}
                        >
                          {t(kindLabelKey(hit.kind))}
                        </span>
                      </button>
                      {onReveal ? (
                        <button type="button" title={revealLabel} aria-label={`${revealLabel} · ${hit.name}`}
                          onFocus={() => setActive(i)}
                          onClick={() => onReveal(hit)}
                          className={`mr-2 shrink-0 rounded-md p-2 ${
                            darkOverlay ? "text-white/60 hover:bg-white/10" : "text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800"
                          }`}>
                          <FolderOpen size={14} aria-hidden="true" />
                        </button>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          {current ? (
            <aside
              className={`hidden w-[42%] max-w-[20rem] shrink-0 flex-col overflow-y-auto border-l p-4 sm:flex ${
                darkOverlay
                  ? "border-white/10 text-white"
                  : "border-zinc-100 dark:border-zinc-800"
              }`}
            >
              <span className="mb-3 block">
                <FilePreview
                  path={current.path}
                  pdfPage={current.kind === "pdf" ? current.loc ?? undefined : undefined}
                  kind={current.kind}
                  size={36}
                  fit="contain"
                  className="h-36 w-full rounded-lg"
                />
              </span>
              <p className={`truncate text-[13px] font-medium ${darkOverlay ? "text-white" : ""}`}>
                {current.name}
              </p>
              {currentDirectory ? (
                <p title={currentDirectory}
                  className={`mt-1 truncate text-[11px] leading-snug ${
                    darkOverlay ? "text-white/55" : "text-zinc-500"
                  }`}>
                  {displayPath(currentDirectory)}
                </p>
              ) : null}
              <p
                className={`mt-3 text-[11px] ${darkOverlay ? "text-white/45" : "text-zinc-500"}`}
              >
                {current.size != null ? formatBytes(current.size) : "—"}
                {current.mtime
                  ? ` · ${new Date(current.mtime).toLocaleDateString()}`
                  : ""}
              </p>
              {current.matchLabel ? (
                <p
                  className={`mt-2 text-[12px] ${darkOverlay ? "text-white/70" : "text-zinc-600 dark:text-zinc-300"}`}
                >
                  {current.matchLabel}
                </p>
              ) : currentLocation != null && current.kind !== "pdf" ? (
                <p
                  className={`mt-2 text-[12px] ${darkOverlay ? "text-white/70" : "text-zinc-600 dark:text-zinc-300"}`}
                >
                  {t("search.matchesFrame", { time: formatTime(currentLocation) })}
                </p>
              ) : null}
              {current.excerpt && current.excerpt.trim() !== current.name ? (
                <p
                  className={`mt-2 line-clamp-4 text-[11px] ${
                    darkOverlay ? "text-white/40" : "text-zinc-400"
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
                    darkOverlay
                      ? "bg-white/10 text-white hover:bg-white/15"
                      : "bg-zinc-100 hover:bg-zinc-200 dark:bg-zinc-800 dark:hover:bg-zinc-700"
                  }`}
                >
                  {t("search.openFile")}
                </button>
                {currentLocation != null ? (
                  <button
                    type="button"
                    onClick={() => onOpen(current, currentLocation)}
                    className={`rounded-lg px-3 py-1.5 text-left text-[12px] ${
                      darkOverlay
                        ? "text-white/80 hover:bg-white/10"
                        : "text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800"
                    }`}
                  >
                    {current.kind === "pdf"
                      ? t("search.openPage", { page: currentLocation })
                      : t("search.openAt")}
                  </button>
                ) : null}
                {onReveal ? (
                  <button
                    type="button"
                    onClick={() => onReveal(current)}
                    className={`rounded-lg px-3 py-1.5 text-left text-[12px] ${
                      darkOverlay
                        ? "text-white/80 hover:bg-white/10"
                        : "text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800"
                    }`}
                  >
                    {revealLabel}
                  </button>
                ) : null}
              </div>
            </aside>
          ) : null}
        </div>
      ) : (
        <p className="px-4 py-5 text-center text-[13px] text-zinc-600 dark:text-zinc-300">
          {t("search.empty")}
        </p>
      )}

      <div
        className={`flex shrink-0 items-center justify-between gap-3 border-t px-4 py-2 text-[11px] ${
          darkOverlay
            ? "border-white/10 text-zinc-300"
            : "border-zinc-100 text-zinc-600 dark:border-zinc-800 dark:text-zinc-300"
        }`}
      >
        <p className="truncate" role="status">{status}</p>
        <p className="shrink-0">
          <span className="inline-flex items-center gap-1">
            <CornerDownLeft size={11} /> {t("search.toOpen")}
          </span>
        </p>
      </div>
      {glance ? <SearchGlance hit={glance} onClose={() => setGlance(null)} /> : null}
    </div>
  );
}

function SearchGlance({ hit, onClose }: { hit: SearchHit; onClose: () => void }) {
  const { t } = useI18n();
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  return (
    <dialog
      ref={dialog}
      aria-label={`${t("search.preview")} · ${hit.name}`}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onKeyDown={(event) => {
        if (event.key !== " " || event.target instanceof HTMLMediaElement) return;
        event.preventDefault();
        if (!event.repeat) onClose();
      }}
      className={isElectron
        ? "m-auto max-h-[calc(100dvh-2rem)] w-[min(42rem,calc(100%-2rem))] max-w-none overflow-auto rounded-xl bg-white text-zinc-900 backdrop:bg-black/55 backdrop:backdrop-blur-sm dark:bg-zinc-900 dark:text-zinc-100"
        : "fixed inset-0 m-0 h-dvh max-h-none w-full max-w-none bg-transparent text-zinc-900 backdrop:bg-transparent open:flex open:flex-col dark:text-zinc-100"}
    >
      {!isElectron && <div className="shrink-0 bg-white dark:bg-zinc-950"><DesktopAppBanner /></div>}
      <div className={isElectron ? "" : "web-modal-backdrop flex min-h-0 flex-1 items-center justify-center p-4"}>
      <div className="max-h-full w-full max-w-2xl overflow-auto rounded-xl border border-zinc-200 bg-white p-3 shadow-xl dark:border-zinc-700 dark:bg-zinc-900">
      <div className="mb-2 flex items-center justify-between gap-3">
        <h2 className="truncate text-sm font-medium">{hit.name}</h2>
        <button type="button" onClick={onClose} aria-label={t("common.close")}
          className="shrink-0 rounded p-1.5 hover:bg-zinc-100 dark:hover:bg-zinc-800">
          <X size={16} aria-hidden="true" />
        </button>
      </div>
      <FilePreview
        path={hit.path}
        kind={hit.kind}
        pdfPage={hit.kind === "pdf" ? hit.loc ?? undefined : undefined}
        size={48}
        fit="contain"
        interactive
        className="h-[min(60dvh,28rem)] w-full rounded-lg"
      />
      {hit.excerpt && hit.excerpt.trim() !== hit.name ? (
        <p className="mt-2 line-clamp-3 text-xs text-zinc-600 dark:text-zinc-400">{hit.excerpt}</p>
      ) : null}
      </div>
      </div>
    </dialog>
  );
}
