"use client";

import { useEffect, useState } from "react";
import { indexClient, subscribeIndex } from "./client";
import type { EngineEvent, EngineStatus } from "../engine/types";

const EMPTY: EngineStatus = {
  ready: false,
  paused: false,
  onBattery: false,
  onboarded: true,
  indexOnBattery: true,
  launchAtLogin: false,
  fingerprint: "",
  model: { phase: "model", percent: 0, file: null, status: "idle" },
  drives: [],
  filesIndexed: 0,
  filesPending: 0,
  filesFailed: 0,
};

export function useIndexStatus(): EngineStatus {
  const [status, setStatus] = useState<EngineStatus>(EMPTY);

  useEffect(() => {
    let cancelled = false;
    let pullTimer: number | undefined;
    let requestId = 0;
    const visible = () => document.visibilityState !== "hidden";
    async function refresh() {
      if (!visible()) return;
      const id = ++requestId;
      try {
        const next = await indexClient.status();
        if (cancelled || id !== requestId || !visible()) return;
        setStatus((s) => {
          const inflight =
            s.model.status === "downloading" || s.model.status === "loading";
          const polledIdle = next.model.status === "idle";
          return inflight && polledIdle ? { ...next, model: s.model } : next;
        });
      } catch {
        // Worker/IPC may not be ready yet.
      }
    }
    void refresh();
    const unsub = subscribeIndex((event: EngineEvent) => {
      if (!visible()) return;
      if (event.phase === "model") {
        setStatus((s) => ({ ...s, model: event }));
      }
      if (event.phase === "index") {
        setStatus((s) => {
          const prev = s.drives.find((d) => d.driveId === event.mountId);
          const nextDrive = {
            driveId: event.mountId,
            enabled: prev?.enabled ?? true,
            label: event.label,
            path: event.path ?? prev?.path ?? "",
            done: event.done,
            total: event.total,
            etaSec: event.etaSec,
            fileName: event.fileName,
            state:
              event.state ??
              (event.done >= event.total && event.total > 0
                ? ("done" as const)
                : ("indexing" as const)),
          };
          const drives = prev
            ? s.drives.map((d) => (d.driveId === event.mountId ? { ...d, ...nextDrive } : d))
            : [...s.drives, nextDrive];
          return { ...s, drives };
        });
      }
      if (event.phase === "status") {
        setStatus((s) => ({ ...s, paused: event.paused, onBattery: event.onBattery }));
      }
      if (pullTimer === undefined) {
        pullTimer = window.setTimeout(() => {
          pullTimer = undefined;
          void refresh();
        }, 250);
      }
    });
    document.addEventListener("visibilitychange", refresh);
    const timer = window.setInterval(() => void refresh(), 10_000);
    return () => {
      document.removeEventListener("visibilitychange", refresh);
      cancelled = true;
      unsub();
      window.clearInterval(timer);
      window.clearTimeout(pullTimer);
    };
  }, []);

  return status;
}
