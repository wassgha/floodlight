"use client";

import { useId, useState } from "react";
import { Settings } from "lucide-react";
import Popover, { PopoverContent, PopoverTrigger } from "./Popover";
import SettingsPanel from "./SettingsPanel";
import { useI18n } from "./I18nProvider";
import { isElectron } from "@/lib/platform";

export default function SettingsMenu() {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const { t } = useI18n();

  if (isElectron) {
    return (
      <button
        type="button"
        aria-label={t("common.settings")}
        title={t("common.settings")}
        onClick={() => window.floodlightDesktop?.openSettings()}
        className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-zinc-500 transition hover:bg-zinc-100 hover:text-zinc-800 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
      >
        <Settings size={16} />
      </button>
    );
  }

  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      placement="bottom-end"
      backdrop
    >
      <div className="relative z-30 shrink-0">
        <PopoverTrigger>
          <button
            type="button"
            aria-label={t("common.settings")}
            aria-haspopup="dialog"
            aria-expanded={open}
            aria-controls={panelId}
            title={t("common.settings")}
            onClick={() => setOpen((v) => !v)}
            className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-zinc-500 transition hover:bg-zinc-100 hover:text-zinc-800 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
          >
            <Settings size={16} />
          </button>
        </PopoverTrigger>

        <PopoverContent
          id={panelId}
          role="dialog"
          aria-label={t("common.settings")}
          className="z-40 w-[18rem] overflow-hidden"
        >
          <SettingsPanel onNavigate={() => setOpen(false)} />
        </PopoverContent>
      </div>
    </Popover>
  );
}
