import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import { useAvatar } from '../../data/hooks.ts';
import { loadWishCompanions, type WishCompanion, type WishCompanionSummary } from '../../data/wishes.ts';
import { t } from '../../i18n/index.ts';
import { Sheet } from '../../ui/Sheet.tsx';
import { Avatar } from '../me/Avatar.tsx';

// 「也想做」「做過」的一行文字（02 C〈誰也想做、誰做過〉）：「阿美也想做」「阿美和其他 2 人也想做」「小華做過」；
// 沒有人看得到名字（都是更遠的朋友）時只寫人數。沒有人就不顯示（回 null）
export function companionLine(kind: 'also' | 'cooked', count: number, name: string | null): string | null {
  if (count <= 0) return null;
  if (!name) return t(`wish.companions.${kind}Anon`, { n: count });
  return count === 1 ? t(`wish.companions.${kind}`, { name }) : t(`wish.companions.${kind}More`, { name, n: count - 1 });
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

// 想做卡片上的兩行：疊起來的頭像＋文字，點了打開名單面板。沒有人就不顯示。
// 動態的想做卡片與（2-33）想做清單共用；wishId 是那則想做的 ID
export function WishCompanionLines({ wishId, summary }: { wishId: string; summary: WishCompanionSummary }) {
  const [open, setOpen] = useState(false);
  const also = companionLine('also', summary.alsoCount, summary.alsoName);
  const cooked = companionLine('cooked', summary.cookedCount, summary.cookedName);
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
      {also && line(also, summary.alsoUserIds, summary.alsoName)}
      {cooked && line(cooked, summary.cookedUserIds, summary.cookedName)}
      {open && <WishCompanionsSheet wishId={wishId} onClose={() => setOpen(false)} />}
    </div>
  );
}

// 名單面板：「也想做」「做過」兩段，做過的點了進那筆紀錄（只標成做過了的不能點）。
// 名單與身分都由資料庫判斷（wish_companions），這裡只負責顯示
export function WishCompanionsSheet({ wishId, onClose }: { wishId: string; onClose: () => void }) {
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
        ) : list.isSuccess && rows.length === 0 ? (
          <p className="m-0 text-caption text-ink-muted">{t('wish.companions.empty')}</p>
        ) : (
          <>
            <Section title={t('wish.companions.sectionAlso')} rows={also} onClose={onClose} />
            <Section title={t('wish.companions.sectionCooked')} rows={cooked} onClose={onClose} />
          </>
        )}
      </div>
    </Sheet>
  );
}

function Section({ title, rows, onClose }: { title: string; rows: WishCompanion[]; onClose: () => void }) {
  if (rows.length === 0) return null;
  return (
    <section className="flex flex-col">
      <h3 className="m-0 text-caption font-bold text-ink-muted">{`${title} ${rows.length}`}</h3>
      <ul className="m-0 flex list-none flex-col p-0">
        {rows.map((r, i) => (
          <PersonRow key={r.userId ?? `anon-${i}`} row={r} onClose={onClose} />
        ))}
      </ul>
    </section>
  );
}

function PersonRow({ row, onClose }: { row: WishCompanion; onClose: () => void }) {
  const named = row.level !== 'anonymous' && row.userId !== null;
  const avatar = useAvatar(named ? (row.userId ?? undefined) : undefined);
  const inner = (
    <>
      {named ? (
        <Avatar photo={avatar.data} name={row.name || '?'} size={36} />
      ) : (
        <span aria-hidden="true" className="size-9 shrink-0 rounded-full bg-surface-2" />
      )}
      <span className={`min-w-0 flex-1 truncate text-list ${named ? 'text-ink' : 'text-ink-muted'}`}>
        {named ? row.name : t('social.reactorsAnonymous')}
      </span>
      {row.kind === 'cooked' && !row.cookId && <span className="shrink-0 text-small text-ink-muted">{t('wish.companions.cookedNoRecord')}</span>}
    </>
  );
  return (
    <li className="min-h-12">
      {row.cookId ? (
        <Link to={`/cook/${row.cookId}`} onClick={onClose} className="flex min-h-12 items-center gap-3 py-1 text-ink no-underline">
          {inner}
        </Link>
      ) : (
        <div className="flex min-h-12 items-center gap-3 py-1">{inner}</div>
      )}
    </li>
  );
}
