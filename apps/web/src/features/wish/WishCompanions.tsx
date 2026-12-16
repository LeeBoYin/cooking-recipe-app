import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import { useAvatar } from '../../data/hooks.ts';
import { useSession } from '../../data/auth.ts';
import { peopleText } from '../../data/peopleLine.ts';
import { loadWishCompanions, type WishCompanion, type WishCompanionSummary } from '../../data/wishes.ts';
import { t } from '../../i18n/index.ts';
import { Sheet } from '../../ui/Sheet.tsx';
import { PeopleSkeleton } from '../../ui/Skeleton.tsx';
import { Avatar } from '../me/Avatar.tsx';
import { PersonTap } from '../person/PersonTap.tsx';
import { Icon } from '../shell/Icon.tsx';

// 「也想做」「做過」的一行文字（02 C〈誰也想做、誰做過〉）：「阿美也想做這道」「你、阿美和其他 2 位朋友也做過這道」；
// 沒有人看得到名字（都是更遠的朋友）、也沒有你時只寫人數。沒有人就不顯示（回 null）
export function companionLine(kind: 'also' | 'cooked', count: number, names: string[], you = false): string | null {
  if (count <= 0 && !you) return null;
  const who = peopleText({ you, names, others: count });
  return who ? t(`wish.companions.${kind}`, { who }) : t(`wish.companions.${kind}Anon`, { n: count });
}

// 疊起來的小頭像（最多三位，後面的壓在前面的邊上）
// name：最近那一位的名字（沒有大頭貼時顯示第一個字）；其他位只有 ID，沒有大頭貼時顯示問號
function StackedAvatars({ userIds, name }: { userIds: string[]; name: string | null }) {
  return (
    <span aria-hidden="true" className="flex shrink-0">
      {userIds.map((id, i) => (
        <StackedAvatar key={id} userId={id} first={i === 0} name={i === 0 ? name : null} />
      ))}
    </span>
  );
}

function StackedAvatar({ userId, first, name }: { userId: string; first: boolean; name: string | null }) {
  const avatar = useAvatar(userId);
  return (
    <span className={`rounded-full border-2 border-solid border-bg ${first ? '' : '-ml-2'}`}>
      <Avatar photo={avatar.data} name={name || '?'} size={22} />
    </span>
  );
}

// 有「你」時，你的頭像排第一，總共還是最多三位
function withYou(you: boolean, viewerId: string | undefined, ids: string[]): string[] {
  return you && viewerId ? [viewerId, ...ids].slice(0, 3) : ids;
}

// 想做卡片上的兩行：疊起來的頭像＋文字，點了打開名單面板。沒有人就不顯示。
// 動態的想做卡片與（2-33）想做清單共用；wishId 是那則想做的 ID
export function WishCompanionLines({ wishId, summary }: { wishId: string; summary: WishCompanionSummary }) {
  const [open, setOpen] = useState(false);
  const viewerId = useSession()?.user.id;
  const also = companionLine('also', summary.alsoCount, summary.alsoNames, summary.youAlso);
  const cooked = companionLine('cooked', summary.cookedCount, summary.cookedNames, summary.youCooked);
  if (!also && !cooked) return null;
  const line = (text: string, ids: string[], name: string | null) => (
    <button
      type="button"
      onClick={() => setOpen(true)}
      className="flex min-h-8 items-center gap-2 border-0 bg-transparent p-0 text-left text-small text-ink-muted"
    >
      <StackedAvatars userIds={ids} name={name} />
      <span className="min-w-0 flex-1">{text}</span>
    </button>
  );
  return (
    <div className="flex flex-col">
      {also && line(also, withYou(summary.youAlso, viewerId, summary.alsoUserIds), summary.youAlso ? t('people.you') : summary.alsoName)}
      {cooked && line(cooked, withYou(summary.youCooked, viewerId, summary.cookedUserIds), summary.youCooked ? t('people.you') : summary.cookedName)}
      {open && <WishCompanionsSheet wishId={wishId} summary={summary} onClose={() => setOpen(false)} />}
    </div>
  );
}

// 名單面板：「也想做」「做過」兩段，做過的點了進那筆紀錄（只標成做過了的不能點）。
// 名單與身分都由資料庫判斷（wish_companions），這裡只負責顯示。讀到之前照卡片上已經有的人數放骨架
function WishCompanionsSheet({ wishId, summary, onClose }: { wishId: string; summary: WishCompanionSummary; onClose: () => void }) {
  const list = useQuery({ queryKey: ['wish-companions', wishId], queryFn: () => loadWishCompanions(wishId), staleTime: 0, gcTime: 0 });
  const rows = list.data ?? [];
  const also = rows.filter((r) => r.kind === 'also');
  const cooked = rows.filter((r) => r.kind === 'cooked');
  return (
    <Sheet label={t('wish.companions.title')} onClose={onClose} size="tall">
      <div className="flex flex-col gap-3">
        <h2 className="m-0 text-card-title font-bold">{t('wish.companions.title')}</h2>
        {list.isError ? (
          <p role="alert" className="m-0 text-caption text-error">{t('wish.companions.failed')}</p>
        ) : list.isPending ? (
          <>
            <SectionSkeleton title={t('wish.companions.sectionAlso')} count={summary.alsoCount} />
            <SectionSkeleton title={t('wish.companions.sectionCooked')} count={summary.cookedCount} />
          </>
        ) : rows.length === 0 ? (
          <p className="m-0 text-caption text-ink-muted">{t('wish.companions.empty')}</p>
        ) : (
          <>
            <Section title={t('wish.companions.sectionAlso')} rows={also} />
            <Section title={t('wish.companions.sectionCooked')} rows={cooked} />
          </>
        )}
      </div>
    </Sheet>
  );
}

function SectionSkeleton({ title, count }: { title: string; count: number }) {
  if (count === 0) return null;
  return (
    <section className="flex flex-col">
      <h3 className="m-0 text-caption font-bold text-ink-muted">{`${title} ${count}`}</h3>
      <PeopleSkeleton count={count} />
    </section>
  );
}

function Section({ title, rows }: { title: string; rows: WishCompanion[] }) {
  if (rows.length === 0) return null;
  return (
    <section className="flex flex-col">
      <h3 className="m-0 text-caption font-bold text-ink-muted">{`${title} ${rows.length}`}</h3>
      <ul className="m-0 flex list-none flex-col p-0">
        {rows.map((r, i) => (
          <PersonRow key={r.userId ?? `anon-${i}`} row={r} />
        ))}
      </ul>
    </section>
  );
}

// 頭像和名字到那個人（匿名的不能點）；做過的，名字右邊整段點了進那筆紀錄。換頁時面板自己會關
function PersonRow({ row }: { row: WishCompanion }) {
  const named = row.level !== 'anonymous' && row.userId !== null;
  const avatar = useAvatar(named ? (row.userId ?? undefined) : undefined);
  const name = named ? (row.name ?? '') : t('social.reactorsAnonymous');
  return (
    <li className="flex min-h-12 items-center gap-3">
      <PersonTap userId={named ? row.userId : null} name={name} className="flex min-h-12 min-w-0 items-center gap-3">
        {named ? (
          <Avatar photo={avatar.data} name={row.name || '?'} size={36} />
        ) : (
          <span aria-hidden="true" className="size-9 shrink-0 rounded-full bg-surface-2" />
        )}
        <span className={`min-w-0 truncate text-list ${named ? 'text-ink' : 'text-ink-muted'}`}>{name}</span>
      </PersonTap>
      {row.cookId ? (
        <Link
          to={`/cook/${row.cookId}`}
          aria-label={t('wish.companions.openCook', { name })}
          className="flex min-h-12 min-w-11 flex-1 items-center justify-end text-ink-muted no-underline"
        >
          <Icon name="right" size={18} />
        </Link>
      ) : (
        row.kind === 'cooked' && <span className="ml-auto shrink-0 text-small text-ink-muted">{t('wish.companions.cookedNoRecord')}</span>
      )}
    </li>
  );
}
