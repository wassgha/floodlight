"use client";

import { useEffect, useState } from "react";
import FileKindIcon, { kindTint } from "./FileKindIcon";
import { previewUrlFor, resolvePreviewUrl } from "@/lib/files/web-folder";
import type { FileKind } from "@/lib/index/types";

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
  const syncUrl = previewUrlFor(path);
  const [resolved, setResolved] = useState<{ path: string; url: string } | null>(null);

  useEffect(() => {
    const wantsMedia = kind === "image" || kind === "screenshot" || kind === "video";
    if (!wantsMedia) return;
    let cancelled = false;
    void resolvePreviewUrl(path).then((next) => {
      if (!cancelled && next) setResolved({ path, url: next });
    });
    return () => {
      cancelled = true;
    };
  }, [path, kind]);

  const url = resolved?.path === path ? resolved.url : syncUrl;

  if (url && (kind === "image" || kind === "screenshot")) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img src={url} alt="" className={className ?? "h-16 w-16 rounded-lg object-cover"} />
    );
  }
  if (url && kind === "video") {
    const play = size >= 32;
    return (
      <video
        src={url}
        muted
        playsInline
        autoPlay={play}
        loop={play}
        preload="metadata"
        className={className ?? "h-16 w-16 rounded-lg object-cover"}
      />
    );
  }
  return (
    <span className={kindTint(kind)}>
      <FileKindIcon kind={kind} size={size} />
    </span>
  );
}
