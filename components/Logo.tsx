export default function Logo({
  size = 28,
  className,
}: {
  size?: number;
  className?: string;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      aria-hidden
      className={`rounded-[16px] ring-1 ring-zinc-200 dark:ring-zinc-600 ${className ?? ""}`}
    >
      <rect width="64" height="64" rx="16" fill="#18181b" />
      <path
        d="M32 10c8 10 12 18 12 26a12 12 0 1 1-24 0c0-8 4-16 12-26Z"
        fill="#fbbf24"
      />
      <circle cx="32" cy="36" r="5" fill="#18181b" />
      <path
        d="M20 50h24"
        stroke="#fbbf24"
        strokeWidth="3"
        strokeLinecap="round"
        opacity="0.55"
      />
    </svg>
  );
}
