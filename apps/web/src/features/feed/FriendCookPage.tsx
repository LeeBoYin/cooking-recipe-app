import { useQuery } from '@tanstack/react-query';
import {
  getCookPhotos,
  getCookSources,
  getCookUses,
  getVersionHistory,
  type Cook,
} from '../../data/cooks.ts';
import { getIdentityName } from '../../data/account.ts';
import { useAvatar } from '../../data/hooks.ts';
import { t } from '../../i18n/index.ts';
import { Avatar } from '../me/Avatar.tsx';
import { CookBody } from '../body/CookBody.tsx';
import { AncestorCard } from '../links/AncestorCard.tsx';
import { Carousel } from '../mine/CookPage.tsx';
import { cookOrdinal, dayLabel } from '../mine/model.ts';
import { TopBar } from '../shell/SubPage.tsx';
import { UsesSection } from '../uses/UsesSection.tsx';

// 17 畫面 2：朋友的一筆紀錄，唯讀。照片輪播、作者列、菜名與副標題、完整的做法和心得、用了、參考的祖先卡片。
// 「想做」「我也做了」「反應與留言」在 2-05、2-06 加。
export function FriendCookPage({ cook }: { cook: Cook }) {
  const authorId = cook.user_id as string;
  const name = useQuery({ queryKey: ['identity-name', authorId], queryFn: () => getIdentityName(authorId) });
  const avatar = useAvatar(authorId);
  const photos = useQuery({ queryKey: ['cook-photos', cook.id], queryFn: () => getCookPhotos(cook.id) });
  const sources = useQuery({ queryKey: ['cook-sources', cook.id], queryFn: () => getCookSources(cook.id) });
  const uses = useQuery({ queryKey: ['cook-uses', cook.id], queryFn: () => getCookUses(cook.id) });
  const history = useQuery({ queryKey: ['history', cook.version_id], queryFn: () => getVersionHistory(cook.version_id as string), enabled: !!cook.version_id });

  const who = name.data ?? '';
  const ordinal = history.data ? cookOrdinal(history.data, cook.id) : null;
  const when = ordinal ? t('cook.when', { day: dayLabel(cook.cooked_on), n: ordinal }) : t('cook.whenOnly', { day: dayLabel(cook.cooked_on) });
  const ancestors = (sources.data ?? []).flatMap((s) => (s.ancestors ? [s] : []));

  return (
    <section className="pb-12">
      <TopBar title={who ? t('cook.title', { name: who, dish: cook.title }) : cook.title} />
      <Carousel photos={photos.data ?? []} />
      <div className="mt-3 flex items-center gap-2.5">
        <Avatar photo={avatar.data} name={who || '?'} size={36} />
        <div className="flex min-w-0 flex-1 flex-col">
          <b className="truncate text-list">{who}</b>
          <span className="text-small text-ink-muted">{when}</span>
        </div>
      </div>
      <h2 className="mt-3 mb-0 text-[22px] leading-tight font-bold">{cook.title}</h2>
      {cook.subtitle && <p className="mt-1 mb-0 text-small text-ink-muted break-words">{cook.subtitle}</p>}
      <CookBody body={cook.body} className="mt-3 text-body" />
      <UsesSection uses={uses.data ?? []} />
      {ancestors.length > 0 && (
        <div className="mt-4 flex flex-col gap-2">
          {ancestors.map((s) => s.ancestors && <AncestorCard key={s.id} ancestor={s.ancestors} reference />)}
        </div>
      )}
    </section>
  );
}
