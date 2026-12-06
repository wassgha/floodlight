"use client";

import { useEffect, useRef, useState } from "react";
import FileKindIcon, { kindTint } from "./FileKindIcon";
import { previewUrlFor, resolvePreviewUrl } from "@/lib/files/web-folder";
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
}: {
  path: string;
  kind: FileKind;
  size: number;
  className?: string;
}) {
  const wantsMedia = kind === "image" || kind === "screenshot" || kind === "video";
  const host = useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState(false);
  const [failedPath, setFailedPath] = useState<string | null>(null);
  const failed = failedPath === path;
  const syncUrl = previewUrlFor(path);
  const [resolved, setResolved] = useState<{ path: string; url: string } | null>(null);
  const freezeGif = isGifPath(path);
  const playInline = size >= 36;
  const box = className ?? "h-16 w-16 rounded-lg object-cover";
  const fill = "h-full w-full object-cover";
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
      ) : showMedia && url && kind === "video" ? (
        <video
          src={url}
          muted
          playsInline
          autoPlay={playInline}
          loop={playInline}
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
      ) : (
        <FileKindIcon kind={kind} size={size} />
      )}
    </span>
  );
}
