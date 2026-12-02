// 字標「煮啥」：先用 SVG 佔位，之後換成特別設計的字。「啥」後面那一點是 brand。
export function Wordmark({ label, height = 28 }: { label: string; height?: number }) {
  return (
    <svg
      role="img"
      aria-label={label}
      viewBox="0 0 68 32"
      height={height}
      width={(height * 68) / 32}
      className="text-ink"
    >
      <text x="0" y="25" fill="currentColor" fontSize="26" fontWeight="700" fontFamily="-apple-system, 'PingFang TC', 'Noto Sans TC', 'Microsoft JhengHei', sans-serif" letterSpacing="2">
        煮啥
      </text>
      <circle cx="59" cy="22" r="3.5" className="fill-brand" />
    </svg>
  );
}
