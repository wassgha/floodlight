"use client";

import { useEffect, useState } from "react";

export function shortenHomePath(path: string, homePath: string | null, windows = false): string {
  const home = homePath?.replace(/[/\\]+$/, "");
  if (!home) return path;
  const normalize = (value: string) => windows ? value.replace(/\\/g, "/").toLowerCase() : value;
  if (normalize(path) === normalize(home)) return "~";
  return normalize(path).startsWith(normalize(home) + "/") ? "~" + path.slice(home.length) : path;
}

export function useDisplayPath() {
  const [homePath, setHomePath] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    void window.floodlightDesktop?.fs?.special("home").then((home) => {
      if (active && home.ok) setHomePath(home.path);
    }).catch(() => {});
    return () => { active = false; };
  }, []);
  return (path: string) => shortenHomePath(path, homePath, typeof window !== "undefined" && window.floodlightDesktop?.platform === "win32");
}
