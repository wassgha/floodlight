"use client";

import { useId } from "react";
import { useI18n } from "./I18nProvider";

/** Three-wave mark used as a loader clip, matching the app icon. */
const WAVE_PATHS = [
  "M8 22.5c6.5-8 13.5 8 20 0s13.5 8 20 0 13.5 8 20 0",
  "M8 40.5c6.5-8 13.5 8 20 0s13.5 8 20 0 13.5 8 20 0",
  "M8 58.5c6.5-8 13.5 8 20 0s13.5 8 20 0 13.5 8 20 0",
];

export function LogoGlyph({
  size = 28,
  className = "",
}: {
  size?: number;
  className?: string;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 76 76"
      fill="none"
      className={className}
      aria-hidden
    >
      {WAVE_PATHS.map((d) => (
        <path
          key={d}
          d={d}
          stroke="currentColor"
          strokeWidth="9"
          strokeLinecap="round"
        />
      ))}
    </svg>
  );
}

export default function LogoLoader({
  size = 44,
  className = "",
}: {
  size?: number;
  className?: string;
}) {
  const { t } = useI18n();
  const clipId = `logo-wave-${useId().replace(/:/g, "")}`;

  return (
    <div
      role="img"
      aria-label={t("common.loading")}
      className={`flex items-center justify-center text-zinc-900 dark:text-zinc-100 ${className}`}
      style={{ width: size, height: size }}
    >
      <svg width={size} height={size} viewBox="0 0 76 76" fill="none">
        <defs>
          <clipPath id={clipId}>
            {WAVE_PATHS.map((d) => (
              <path
                key={d}
                d={d}
                stroke="#000"
                strokeWidth="9"
                strokeLinecap="round"
              />
            ))}
          </clipPath>
        </defs>
        <g clipPath={`url(#${clipId})`} fill="currentColor">
          {[0, 1, 2, 3].map((i) => (
            <rect
              key={i}
              className={i % 2 ? "logo-bar logo-bar-alt" : "logo-bar"}
              x={-20}
              y={8 + i * 16}
              width={120}
              height={10}
              rx={5}
              style={{ animationDelay: `${-i * 0.11}s` }}
            />
          ))}
        </g>
      </svg>
    </div>
  );
}
