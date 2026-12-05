"use client";

import { create } from "zustand";
import { isElectron } from "@/lib/platform";
import type { WindowMode } from "@/types/floodlight-desktop";

type ShellState = {
  mode: WindowMode;
  query: string;
  selectedIndex: number;
  setMode: (mode: WindowMode) => void;
  setQuery: (query: string) => void;
  setSelectedIndex: (index: number) => void;
  moveSelection: (delta: number, length: number) => void;
};

export const useShellStore = create<ShellState>((set, get) => ({
  mode: isElectron ? "search" : "workspace",
  query: "",
  selectedIndex: 0,
  setMode: (mode) => {
    set({ mode });
    try {
      window.floodlightDesktop?.setWindowMode(mode);
    } catch {
      // Web build has no bridge.
    }
  },
  setQuery: (query) => set({ query, selectedIndex: 0 }),
  setSelectedIndex: (selectedIndex) => set({ selectedIndex }),
  moveSelection: (delta, length) => {
    if (length <= 0) return;
    const next = (get().selectedIndex + delta + length) % length;
    set({ selectedIndex: next });
  },
}));
