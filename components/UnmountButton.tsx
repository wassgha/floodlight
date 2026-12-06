"use client";

import { Eject } from "lucide-react";
import { useState } from "react";
import { useI18n } from "./I18nProvider";
import { indexClient } from "@/lib/index/client";

export default function UnmountButton({ drive }: { drive: { driveId: number; label: string } }) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const label = t("files.unmount", { folder: drive.label });

  async function unmount() {
    if (!window.confirm(t("files.confirmUnmount", { folder: drive.label }))) return;
    setBusy(true);
    try {
      if (!(await indexClient.removeDrive(drive.driveId))) {
        throw new Error("Index unavailable");
      }
    } catch {
      window.alert(t("files.unmountError"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <button type="button" title={label} aria-label={label} disabled={busy}
      className="flex size-7 shrink-0 items-center justify-center rounded-md text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 disabled:opacity-50 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
      onClick={() => void unmount()}>
      <Eject size={14} aria-hidden="true" />
    </button>
  );
}
