"use client";

import { useEffect, useRef, useState } from "react";
import FileKindIcon, { kindTint } from "./FileKindIcon";
import { previewUrlFor, resolvePreviewUrl } from "@/lib/files/web-folder";
import type { FileKind } from "@/lib/index/types";

function desktopMediaUrl(path: string): string | null {
  if (typeof window === "undefined" || !window.floodlightDesktop) return null;
  return `media://local/?p=${encodeURIComponent(path)}`;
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
    <span ref={host} className={showMedia ? undefined : kindTint(kind)}>
      {showMedia && url && (kind === "image" || kind === "screenshot") ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={url}
          alt=""
          onError={() => setFailedPath(path)}
          className={className ?? "h-16 w-16 rounded-lg object-cover"}
        />
      ) : showMedia && url && kind === "video" ? (
        <video
          src={url}
          muted
          playsInline
          autoPlay={size >= 32}
          loop={size >= 32}
          preload="metadata"
          onError={() => setFailedPath(path)}
          className={className ?? "h-16 w-16 rounded-lg object-cover"}
        />
      ) : (
        <FileKindIcon kind={kind} size={size} />
      )}
    </span>
  );
}
