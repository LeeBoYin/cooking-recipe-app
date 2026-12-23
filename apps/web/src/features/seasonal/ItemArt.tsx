import { ITEM_ICONS } from './itemIcons.ts';

// 當季食材的插圖（17〈當季食材的插圖〉）：裝飾，旁邊一定有名稱。還沒畫的留空，位置不變
export function ItemArt({ name }: { name: string }) {
  return (
    <svg
      aria-hidden
      width={56}
      height={56}
      viewBox="0 0 24 24"
      fill="none"
      stroke="var(--c-ink-muted)"
      strokeWidth={1.1}
      strokeLinecap="round"
      strokeLinejoin="round"
      className="self-center"
    >
      {ITEM_ICONS[name]?.map((d) => <path key={d} d={d} />)}
    </svg>
  );
}
