"use client";

import { useEffect, useState, useSyncExternalStore } from "react";

export interface WindowChrome {
  /** The native title bar is hidden — the page must supply its own drag region. */
  draggable: boolean;
  /** Leave room at the top-left for the macOS traffic lights (hidden in full screen). */
  trafficLights: boolean;
}

const subscribePlatform = () => () => {};
const isMacRenderer = () => window.floodlightDesktop?.platform === "darwin";
const isWebServer = () => false;

/**
 * Describes how much window chrome the page is responsible for drawing. In a
 * browser tab this is all false; in the Electron shell on macOS the title bar
 * is hidden (see electron/main.ts) so the top bar doubles as the drag handle.
 */
export function useWindowChrome(): WindowChrome {
  const [fullScreen, setFullScreen] = useState(false);

  useEffect(() => {
    const desktop = window.floodlightDesktop;
    if (!desktop) return;
    let active = true;
    // The window may already be full screen when this mounts.
    void desktop.isFullScreen().then((value) => {
      if (active) setFullScreen(value);
    });
    const unsubscribe = desktop.onFullScreenChange(setFullScreen);
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  const draggable = useSyncExternalStore(subscribePlatform, isMacRenderer, isWebServer);

  return { draggable, trafficLights: draggable && !fullScreen };
}
