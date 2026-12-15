import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router';
import {
  getCookSources,
  getCookUses,
  getVersionHistory,
  type Cook,
} from '../../data/cooks.ts';
import { getIdentityName } from '../../data/account.ts';
import { useAvatar } from '../../data/hooks.ts';
import { t } from '../../i18n/index.ts';
import { Button } from '../../ui/Button.tsx';
import { useShareCook } from '../../share/useShareCook.ts';
import { Icon } from '../shell/Icon.tsx';
import { Avatar } from '../me/Avatar.tsx';
import { PersonTap } from '../person/PersonTap.tsx';
import { CookBody } from '../body/CookBody.tsx';
import { AncestorCard } from '../links/AncestorCard.tsx';
import { Carousel, useCookPhotos } from '../mine/CookPage.tsx';
import { cookOrdinal, dayLabel } from '../mine/model.ts';
import { TopBar } from '../shell/SubPage.tsx';
import { getCookMyWish } from '../../data/wishes.ts';
import { getCookMyCooked } from '../../data/myCooked.ts';
import { dateText, ymdText } from '../wish/WishList.tsx';
import { WishSheet } from '../wish/WishSheet.tsx';
import { UsesSection } from '../uses/UsesSection.tsx';
import { SocialSection } from '../social/SocialSection.tsx';
import { CookOrigin } from './CookOrigin.tsx';
import { MyCookedHint } from './MyCookedHint.tsx';

// 17 畫面 2：朋友的一筆紀錄，唯讀。照片輪播、作者列、菜名與副標題、完整的做法和心得、用了、參考的祖先卡片。
// 菜名右邊「我也想做」（收進想做，來源是這一筆；已收進時換成灰色的「已在想做」）；自己做過同一道菜時不放（02 C）；底下是反應列與留言。
// 沒有置底列，也沒有「我做了」：想做朋友的菜，一律先收進想做，再從想做按「我做了」寫。
export function FriendCookPage({ cook }: { cook: Cook }) {
  const authorId = cook.user_id as string;
  const name = useQuery({ queryKey: ['identity-name', authorId], queryFn: () => getIdentityName(authorId) });
  const avatar = useAvatar(authorId);
  const photos = useCookPhotos(cook.id);
  const sources = useQuery({ queryKey: ['cook-sources', cook.id], queryFn: () => getCookSources(cook.id) });
  const uses = useQuery({ queryKey: ['cook-uses', cook.id], queryFn: () => getCookUses(cook.id) });
  const history = useQuery({ queryKey: ['history', cook.version_id], queryFn: () => getVersionHistory(cook.version_id as string), enabled: !!cook.version_id });

  // 我有沒有對得到的想做（'wishes' 開頭：收進想做、做過了、刪除之後會一起重讀）
  const myWish = useQuery({ queryKey: ['wishes', 'cook-my-wish', cook.id], queryFn: () => getCookMyWish(cook.id) }).data ?? null;

  // 我有沒有做過同一道菜（發佈新紀錄後會一起重讀）
  const myCooked = useQuery({ queryKey: ['published-cooks', 'cook-my-cooked', cook.id], queryFn: () => getCookMyCooked(cook.id) }).data ?? null;

  const navigate = useNavigate();
  const [wishing, setWishing] = useState(false);
  const shareCook = useShareCook(cook);
  const who = name.data ?? '';
  const ordinal = history.data ? cookOrdinal(history.data, cook.id) : null;
  const when = ordinal ? t('cook.when', { day: dayLabel(cook.cooked_on), n: ordinal }) : t('cook.whenOnly', { day: dayLabel(cook.cooked_on) });
  const ancestors = (sources.data ?? []).flatMap((s) => (s.ancestors ? [s] : []));

  return (
    <section className="pb-8">
      <TopBar className=""
        title={who ? t('cook.title', { name: who, dish: cook.title }) : cook.title}
        right={
          <button
            type="button"
            aria-label={t('cook.share')}
            onClick={() => void shareCook()}
            className="grid size-11 place-items-center border-0 bg-transparent text-ink"
          >
            <Icon name="share" size={22} />
          </button>
        }
      />
      <Carousel photos={photos} />
      <div className="mt-3 flex h-9 items-center gap-2.5">
        <PersonTap userId={who ? authorId : null} name={who} label={who || undefined} className="flex shrink-0 rounded-full">
          <Avatar photo={avatar.data} name={who || '?'} size={36} />
        </PersonTap>
        <div className="flex min-w-0 flex-1 flex-col items-start">
          <PersonTap userId={who ? authorId : null} name={who} className="flex max-w-full">
            <b className="truncate text-list">{who}</b>
          </PersonTap>
          <span className="text-small text-ink-muted">{when}</span>
        </div>
      </div>
      {/* 菜名很長時在左邊換行，按鈕固定在右邊、對齊第一行（和自己的紀錄頁「又做了一次」同位置、同樣式） */}
      <div className="mt-3 flex items-start gap-3">
        <h2 className="m-0 min-w-0 flex-1 text-[22px] leading-tight font-bold break-words">{cook.title}</h2>
        {!myCooked &&
          (myWish ? (
            <Button variant="muted" className="-mt-0.5 shrink-0" onClick={() => void navigate('/wishes')}>
              {t('cook.friend.alreadyWish')}
            </Button>
          ) : (
            <Button variant="outline" className="-mt-0.5 shrink-0" onClick={() => setWishing(true)}>
              <Icon name="plus" size={16} />
              {t('cook.friend.wish')}
            </Button>
          ))}
      </div>
      {cook.subtitle && <p className="mt-1 mb-0 text-small text-ink-muted break-words">{cook.subtitle}</p>}
      {myCooked ? (
        // 這筆接著我的做時，來源那一行已經寫了，不重複
        myCooked.relation !== 'from_mine' && (
          <MyCookedHint cookId={cook.id} cooked={myCooked} text={t('cook.friend.alsoCooked', { date: ymdText(myCooked.lastOn) })} className="mt-2 min-h-11" />
        )
      ) : myWish && (
        <Link to="/wishes" className="mt-2 flex min-h-11 items-center gap-1.5 text-small text-ink-muted no-underline">
          <Icon name="bulb" size={16} className="shrink-0" />
          {myWish.relation === 'from_this' ? t('cook.friend.fromThis') : t('cook.friend.alsoWish', { date: dateText(new Date(myWish.addedAt)) })}
        </Link>
      )}
      <CookOrigin sources={sources.data ?? []} />
      <CookBody body={cook.body} className="mt-3 text-body" />
      <UsesSection uses={uses.data ?? []} />
      {ancestors.length > 0 && (
        <div className="mt-4 flex flex-col gap-2">
          {ancestors.map((s) => s.ancestors && <AncestorCard key={s.id} ancestor={s.ancestors} reference />)}
        </div>
      )}
      <SocialSection postId={cook.id} postKind="cook" postAuthorId={authorId} />
      {wishing && <WishSheet initial={{ title: cook.title, sourceCookId: cook.id }} onClose={() => setWishing(false)} />}
    </section>
  );
}
