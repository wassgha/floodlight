"use client";

import { Bug, ExternalLink, HomeIcon, Moon, Pause, Play, Sun } from "lucide-react";
import {
  DiscordIcon,
  DISCORD_INVITE_URL,
  GitHubIcon,
  GITHUB_REPO_URL,
  WEBSITE_URL,
  XIcon,
  X_PROFILE_URL,
} from "./SocialLinks";
import { useAppearance } from "@/hooks/useAppearance";
import { useTelemetryPref } from "@/hooks/useTelemetryPref";
import type { Appearance } from "@/lib/theme";
import { useI18n } from "./I18nProvider";
import {
  UI_LOCALES,
  UI_LOCALE_META,
  isUiLocalePreference,
} from "@/lib/i18n";
import UnmountButton from "./UnmountButton";
import { useIndexStatus } from "@/lib/index/use-index";
import { indexClient } from "@/lib/index/client";
import { getFileSource } from "@/lib/files/source";
import FileKindIcon, { kindTint } from "./FileKindIcon";
import { DriveIndexRing } from "./IndexRing";

const MENU_LINKS = [
  { labelKey: "settings.support", href: DISCORD_INVITE_URL, Icon: DiscordIcon },
  {
    labelKey: "settings.reportIssue",
    href: `${GITHUB_REPO_URL}/issues`,
    Icon: Bug,
  },
  { labelKey: "settings.homepage", href: WEBSITE_URL, Icon: HomeIcon },
  { labelKey: "settings.github", href: GITHUB_REPO_URL, Icon: GitHubIcon },
  { labelKey: "settings.followX", href: X_PROFILE_URL, Icon: XIcon },
] as const;

export default function SettingsPanel({
  variant = "popover",
  onNavigate,
}: {
  variant?: "popover" | "page";
  onNavigate?: () => void;
}) {
  const { appearance, setAppearance } = useAppearance();
  const { enabled: telemetry, setEnabled: setTelemetry } = useTelemetryPref();
  const { t, preference, setPreference } = useI18n();
  const index = useIndexStatus();
  const page = variant === "page";
  const sectionClass = page
    ? "rounded-xl bg-white px-4 py-3 dark:bg-zinc-900"
    : "border-b border-zinc-100 px-3 py-2.5 dark:border-zinc-800";

  return (
    <div className={page ? "mx-auto flex max-w-lg flex-col gap-3 px-4 py-4" : ""}>
      <section className={sectionClass}>
        <h2 className="mb-2 text-[12px] font-medium text-zinc-700 dark:text-zinc-300">
          {t("settings.appearance")}
        </h2>
        <div
          className="grid grid-cols-2 gap-0.5 rounded-lg bg-zinc-100 p-0.5 dark:bg-zinc-800"
          role="radiogroup"
          aria-label={t("settings.appearance")}
        >
          <AppearanceOption
            value="light"
            label={t("settings.light")}
            icon={Sun}
            selected={appearance === null ? undefined : appearance === "light"}
            onSelect={setAppearance}
          />
          <AppearanceOption
            value="dark"
            label={t("settings.dark")}
            icon={Moon}
            selected={appearance === null ? undefined : appearance === "dark"}
            onSelect={setAppearance}
          />
        </div>
      </section>

      <section className={sectionClass}>
        <label className="block text-[11px] font-medium tracking-wide text-zinc-400 dark:text-zinc-500">
          {t("settings.interfaceLanguage")}
          <select
            value={preference}
            onChange={(event) => {
              const next = event.target.value;
              if (isUiLocalePreference(next)) setPreference(next);
            }}
            className="mt-2 block h-8 w-full rounded-lg border border-zinc-200 bg-white px-2 text-[12px] text-zinc-700 outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200"
          >
            <option value="system">{t("common.system")}</option>
            {UI_LOCALES.map((locale) => (
              <option key={locale} value={locale}>
                {UI_LOCALE_META[locale].nativeLabel}
              </option>
            ))}
          </select>
        </label>
      </section>

      <section className={sectionClass}>
        <h2 className="mb-2 text-[12px] font-medium text-zinc-700 dark:text-zinc-300">
          {t("settings.drives")}
        </h2>
        {index.drives.length === 0 ? (
          <p className="text-[12px] text-zinc-500">{t("index.idle")}</p>
        ) : (
          <ul className="space-y-1.5">
            {index.drives.map((d) => (
              <li key={d.driveId} className="flex items-center gap-2">
                <FileKindIcon kind="folder" size={14} className={kindTint("folder")} />
                <span className="min-w-0 flex-1 truncate text-[12px] text-zinc-700 dark:text-zinc-300">
                  {d.label}
                </span>
                <DriveIndexRing progress={d} model={index.model} drives={index.drives} size={14} />
                <UnmountButton drive={d} />
              </li>
            ))}
          </ul>
        )}
        <div className="mt-2 flex gap-2">
          <button
            type="button"
            onClick={async () => {
              const res = await getFileSource()?.pickFolder();
              if (res?.ok) {
                await indexClient.addDrive(res.path, {
                  label: res.name,
                  files: res.files,
                });
                await indexClient.startIndex();
              }
            }}
            className="text-[12px] text-zinc-600 hover:underline dark:text-zinc-300"
          >
            {t("settings.addDrive")}
          </button>
          {index.drives.some((d) => d.state === "indexing" || d.state === "crawling") ||
          index.paused ? (
            <button
              type="button"
              onClick={() => void (index.paused ? indexClient.resume() : indexClient.pause())}
              className="inline-flex items-center gap-1 text-[12px] text-zinc-600 hover:underline dark:text-zinc-300"
            >
              {index.paused ? <Play size={11} /> : <Pause size={11} />}
              {index.paused ? t("index.resume") : t("index.pause")}
            </button>
          ) : null}
        </div>
      </section>

      <section className={page ? sectionClass : "px-2 py-2.5"}>
        <h2 className="mb-2 text-[12px] font-medium text-zinc-700 dark:text-zinc-300">
          {t("settings.privacy")}
        </h2>
        <label className="flex cursor-pointer items-start gap-2.5">
          <input
            type="checkbox"
            checked={telemetry}
            onChange={(e) => setTelemetry(e.target.checked)}
            className="mt-0.5 h-3.5 w-3.5 shrink-0 cursor-pointer accent-transparent"
          />
          <span>
            <span className="block text-[12px] text-zinc-700 dark:text-zinc-300">
              {t("settings.helpImprove")}
            </span>
            <span className="mt-0.5 block text-[11px] leading-snug text-zinc-400 dark:text-zinc-500">
              {t("settings.telemetryHelp")}
            </span>
          </span>
        </label>
      </section>
      <section
        className={`border-b border-zinc-100 dark:border-zinc-800 ${
          page ? "flex flex-wrap gap-1 border-b-0 px-1" : "px-1.5 py-1.5"
        }`}
      >
        {MENU_LINKS.map(({ labelKey, href, Icon }) => (
          <a
            key={labelKey}
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={() => onNavigate?.()}
            className={`flex items-center gap-2 rounded-md px-2 py-1.5 text-zinc-600 transition hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800/80 ${
              page ? "text-[11px]" : "px-3 py-2 text-[13px]"
            }`}
          >
            <span className="shrink-0 text-zinc-400 dark:text-zinc-500">
              <Icon size={14} />
            </span>
            <span className="flex-1">{t(labelKey)}</span>
            <ExternalLink
              size={12}
              className="shrink-0 text-zinc-300 dark:text-zinc-600"
            />
          </a>
        ))}
      </section>
    </div>
  );
}

function AppearanceOption({
  value,
  label,
  icon: Icon,
  selected,
  onSelect,
}: {
  value: Appearance;
  label: string;
  icon: typeof Sun;
  selected: boolean | undefined;
  onSelect: (value: Appearance) => void;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      onClick={() => onSelect(value)}
      className={`flex cursor-pointer items-center justify-center gap-1 rounded-md px-1.5 py-1 text-[13px] font-medium transition ${
        value === "light"
          ? "bg-white text-zinc-900 shadow-sm dark:bg-transparent dark:text-zinc-400 dark:shadow-none dark:hover:text-zinc-200"
          : "text-zinc-500 hover:text-zinc-800 dark:bg-zinc-700 dark:text-zinc-50 dark:shadow-sm"
      }`}
    >
      <Icon size={14} />
      {label}
    </button>
  );
}
