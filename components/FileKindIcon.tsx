"use client";

import {
  File,
  FileArchive,
  FileAudio,
  FileCode,
  FileImage,
  FileText,
  FileVideo,
  Folder,
} from "lucide-react";
import type { FileKind } from "@/lib/index/types";

export default function FileKindIcon({
  kind,
  size = 18,
  className = "",
}: {
  kind: FileKind;
  size?: number;
  className?: string;
}) {
  const props = { size, className, strokeWidth: 1.75, "aria-hidden": true as const };
  switch (kind) {
    case "folder":
      return <Folder {...props} />;
    case "image":
    case "screenshot":
      return <FileImage {...props} />;
    case "video":
      return <FileVideo {...props} />;
    case "audio":
      return <FileAudio {...props} />;
    case "pdf":
    case "doc":
      return <FileText {...props} />;
    case "code":
      return <FileCode {...props} />;
    default:
      return kind === "other" ? <FileArchive {...props} /> : <File {...props} />;
  }
}

export function kindTint(kind: FileKind): string {
  switch (kind) {
    case "folder":
      return "text-sky-600 dark:text-sky-400";
    case "image":
    case "screenshot":
      return "text-violet-600 dark:text-violet-400";
    case "video":
      return "text-rose-600 dark:text-rose-400";
    case "audio":
      return "text-emerald-600 dark:text-emerald-400";
    case "pdf":
      return "text-red-600 dark:text-red-400";
    case "doc":
      return "text-amber-600 dark:text-amber-400";
    case "code":
      return "text-cyan-700 dark:text-cyan-400";
    default:
      return "text-zinc-500 dark:text-zinc-400";
  }
}
