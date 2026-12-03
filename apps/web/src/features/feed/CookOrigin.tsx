import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { getCook, type CookSource } from '../../data/cooks.ts';
import { getIdentityName } from '../../data/account.ts';
import { t } from '../../i18n/index.ts';

// 接著做、收下的來源（朋友的某一筆紀錄）。看得到那一筆才有菜名與作者；看不到就只顯示「一位朋友」
export function useOriginInfo(cookId: string | null) {
  const cook = useQuery({ queryKey: ['cook', cookId], queryFn: () => getCook(cookId as string), enabled: !!cookId });
  const authorId = cook.data?.user_id ?? null;
  const name = useQuery({ queryKey: ['identity-name', authorId], queryFn: () => getIdentityName(authorId as string), enabled: !!authorId });
  return {
    loading: cook.isPending || (!!authorId && name.isPending),
    cook: cook.data ?? null,
    authorName: name.data ?? null,
  };
}

// 一筆紀錄頁菜名下面的一行：「接著阿美的紅燒肉做」，點了到那一筆
export function CookOrigin({ sources }: { sources: CookSource[] }) {
  const origin = sources.find((s) => (s.kind === 'continue' || s.kind === 'adopt') && s.source_cook_id);
  const info = useOriginInfo(origin?.source_cook_id ?? null);
  if (!origin?.source_cook_id || info.loading) return null;
  const adopt = origin.kind === 'adopt';
  const visible = info.cook && info.authorName;
  const text = visible
    ? t(adopt ? 'origin.adopt' : 'origin.continue', { name: info.authorName as string, dish: info.cook?.title ?? '' })
    : t(adopt ? 'origin.adoptUnknown' : 'origin.continueUnknown');
  const cls = 'mt-1 mb-0 text-small text-ink-muted break-words';
  return visible ? (
    <p className={cls}><Link to={`/cook/${origin.source_cook_id}`} className="text-ink-muted">{text}</Link></p>
  ) : (
    <p className={cls}>{text}</p>
  );
}
