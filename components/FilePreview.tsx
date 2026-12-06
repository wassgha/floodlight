"use client";

import { useEffect, useRef, useState } from "react";
import FileKindIcon, { kindTint } from "./FileKindIcon";
import { previewUrlFor, resolvePreviewUrl } from "@/lib/files/web-folder";
import { pdfThumbnail } from "@/lib/files/pdf-thumbnail";
import type { FileKind } from "@/lib/index/types";

function desktopMediaUrl(path: string): string | null {
  if (typeof window === "undefined" || !window.floodlightDesktop) return null;
  return `media://local/?p=${encodeURIComponent(path)}`;
}

function isGifPath(path: string): boolean {
  const name = path.split(/[\\/]/).pop() ?? path;
  return /\.gif$/i.test(name);
}

/** Still first frame when we can; keep the <img> if canvas freeze fails. */
function FrozenGif({
  url,
  className,
  onError,
}: {
  url: string;
  className?: string;
  onError: () => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [frozenUrl, setFrozenUrl] = useState<string | null>(null);
  const frozen = frozenUrl === url;

  useEffect(() => {
    let cancelled = false;
    const img = new Image();
    img.onload = () => {
      if (cancelled) return;
      const canvas = canvasRef.current;
      if (!canvas) return;
      const w = Math.max(1, img.naturalWidth);
      const h = Math.max(1, img.naturalHeight);
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      try {
        ctx.drawImage(img, 0, 0);
        setFrozenUrl(url);
      } catch {
        // Keep the <img> so a failed freeze still shows a preview.
      }
    };
    img.src = url;
    return () => {
      cancelled = true;
    };
  }, [url]);

  return (
    <>
      {frozen ? null : (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={url} alt="" onError={onError} className={className} />
      )}
      <canvas
        ref={canvasRef}
        className={frozen ? className : "hidden"}
        aria-hidden
      />
    </>
  );
}

export default function FilePreview({
  path,
  kind,
  size,
  className,
  pdfPage = 1,
  fit = "cover",
  interactive = false,
}: {
  path: string;
  kind: FileKind;
  pdfPage?: number;
  fit?: "cover" | "contain";
  interactive?: boolean;
  size: number;
  className?: string;
}) {
  const wantsMedia = kind === "image" || kind === "screenshot" || kind === "video" || kind === "pdf" || (interactive && kind === "audio");
  const host = useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState(false);
  const [failedPath, setFailedPath] = useState<string | null>(null);
  const failed = failedPath === path;
  const syncUrl = previewUrlFor(path);
  const [resolved, setResolved] = useState<{ path: string; url: string } | null>(null);
  const freezeGif = isGifPath(path);
  const playInline = size >= 36;
  const box = className ?? "h-16 w-16 rounded-lg object-cover";
  const fill = `h-full w-full ${fit === "contain" ? "object-contain" : "object-cover"}`;
  const markFailed = () => setFailedPath(path);

  useEffect(() => {
    if (!wantsMedia) return;
    const el = host.current;
    if (!el) return;
    const io = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) setVisible(true);
      },
      { rootMargin: "240px" }
    );
    io.observe(el);
    return () => io.disconnect();
  }, [wantsMedia, path]);

  useEffect(() => {
    if (!wantsMedia || !visible) return;
    if (desktopMediaUrl(path)) return;
    let cancelled = false;
    void resolvePreviewUrl(path).then((next) => {
      if (!cancelled && next) setResolved({ path, url: next });
    });
    return () => {
      cancelled = true;
    };
  }, [path, kind, wantsMedia, visible]);

  const desktopUrl = visible && !failed ? desktopMediaUrl(path) : null;
  const blobUrl = resolved?.path === path ? resolved.url : syncUrl;
  const url = desktopUrl ?? blobUrl;
  const showMedia = Boolean(wantsMedia && visible && !failed && url);
  const [thumbnail, setThumbnail] = useState<{ url: string; page: number; src: string } | null>(null);
  useEffect(() => {
    if (kind !== "pdf" || !showMedia || !url) return;
    let active = true;
    void pdfThumbnail(url, pdfPage, size >= 36 ? 480 : 128).then((src) => {
      if (active) setThumbnail({ url, page: pdfPage, src });
    }).catch(() => {
      if (active) setFailedPath(path);
    });
    return () => { active = false; };
  }, [kind, showMedia, url, path, pdfPage, size]);

  const pdfSrc = thumbnail && thumbnail.url === url && thumbnail.page === pdfPage ? thumbnail.src : null;

  return (
    <span
      ref={host}
      className={`inline-flex shrink-0 items-center justify-center overflow-hidden ${box} ${
        showMedia ? "bg-zinc-200/80 dark:bg-zinc-800/80" : kindTint(kind)
      }`}
    >
      {showMedia && url && (kind === "image" || kind === "screenshot") ? (
        freezeGif ? (
          <FrozenGif url={url} className={fill} onError={markFailed} />
        ) : (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={url}
            alt=""
            loading="lazy"
            decoding="async"
            onError={markFailed}
            className={fill}
          />
        )
      ) : showMedia && kind === "pdf" && pdfSrc ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={pdfSrc} alt="" className="h-full w-full object-contain" />
      ) : showMedia && url && kind === "video" ? (
        <video
          src={url}
          muted={!interactive}
          controls={interactive}
          playsInline
          autoPlay={playInline && !interactive}
          loop={playInline && !interactive}
          preload="metadata"
          onLoadedMetadata={(event) => {
            if (playInline) return;
            try {
              const video = event.currentTarget;
              if (video.currentTime > 0) return;
              video.currentTime = Math.min(0.25, video.duration * 0.05 || 0.1);
            } catch {
              // Some containers reject a seek until data arrives.
            }
          }}
          onError={markFailed}
          className={fill}
        />
      ) : showMedia && url && kind === "audio" ? (
        <audio src={url} controls preload="metadata" className="w-full px-3" />
      ) : (
        <FileKindIcon kind={kind} size={size} />
      )}
    </span>
  );
}
