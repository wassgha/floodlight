"use client";

import { useEffect } from "react";
import SearchPalette from "./SearchPalette";
import Workspace from "./Workspace";
import { isElectron } from "@/lib/platform";
import { startSessionReporting } from "@/lib/telemetry";
import { useShellStore } from "@/lib/store";
import type { MenuCommand } from "@/types/floodlight-desktop";

export default function AppShell() {
  const mode = useShellStore((s) => s.mode);
  const setMode = useShellStore((s) => s.setMode);

  useEffect(() => startSessionReporting(), []);

  useEffect(() => {
    // Web has no floating palette; it is the workspace with search built in.
    if (!isElectron) setMode("workspace");
  }, [setMode]);

  useEffect(() => {
    const desktop = window.floodlightDesktop;
    if (!desktop) return;
    return desktop.onMenuCommand((command: MenuCommand) => {
      if (command.type === "show-search") setMode("search");
      if (command.type === "show-workspace" || command.type === "open-folder") {
        setMode("workspace");
      }
    });
  }, [setMode]);

  if (!isElectron || mode === "workspace") return <Workspace />;
  return <SearchPalette />;
}
