import { Link } from 'react-router';
import { Icon } from '../features/shell/Icon.tsx';

// 小標題右邊的「看全部 ›」：14px 粗體，點擊範圍上下各多 12px（至少 44px 高）。
// 同一頁有好幾個時用 label 讓讀屏軟體分得出是哪一個
export function SeeAllLink({ to, text, label }: { to: string; text: string; label?: string }) {
  return (
    <Link
      to={to}
      aria-label={label}
      className="relative inline-flex shrink-0 items-center gap-0.5 text-caption font-bold text-brand-text no-underline before:absolute before:-inset-y-3 before:-inset-x-2"
    >
      {text}
      <Icon name="forward" size={16} />
    </Link>
  );
}
