import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { REACTION_EMOJI, type ReactionKind } from '@zhusha/core';
import { useAvatar } from '../../data/hooks.ts';
import { groupReactors, loadCommentReactors, loadReactors, type PostSocial, type ReactorPerson } from '../../data/social.ts';
import { t } from '../../i18n/index.ts';
import { Sheet } from '../../ui/Sheet.tsx';
import { PeopleSkeleton } from '../../ui/Skeleton.tsx';
import { Avatar } from '../me/Avatar.tsx';
import { PersonTap } from '../person/PersonTap.tsx';

// 17〈反應列〉的「誰按了」：上面一排分頁（全部與每種反應，圖案加人數），下面每人一列（頭像、名字、他按的圖案）。
// 看不到身分的人是灰色圓點與「一位朋友的朋友」；名單與身分都由資料庫判斷（post_reactors），這裡只負責顯示。
// 名單讀到之前，分頁與人數先用反應列已經有的數字，下面是同樣列數的骨架。
export function ReactorsSheet({ postId, social, onClose }: { postId: string; social: PostSocial; onClose: () => void }) {
  const reactors = useQuery({ queryKey: ['post-reactors', postId], queryFn: () => loadReactors(postId), staleTime: 0, gcTime: 0 });
  const [tab, setTab] = useState<ReactionKind | 'all'>('all');
  const rows = reactors.data ?? [];

  const loading = reactors.isPending;
  const countOf = (kind: ReactionKind) =>
    loading ? (social.reactions.find((r) => r.kind === kind)?.count ?? 0) : groupReactors(rows, kind).length;
  const total = loading ? social.reactorCount : groupReactors(rows, 'all').length;
  // 分頁依反應的人數多到少（同樣多依先按的）
  const kinds = [...new Set((loading ? social.reactions : rows).map((r) => r.kind))].sort((a, b) => countOf(b) - countOf(a));
  const current = kinds.includes(tab as ReactionKind) || tab === 'all' ? tab : 'all';
  const people = groupReactors(rows, current);

  return (
    <Sheet
      label={t('social.reactorsTitle')}
      onClose={onClose}
      size="tall"
      header={() => (
        <div className="flex flex-col gap-2 px-4">
          <h2 className="m-0 text-card-title font-bold">{t('social.reactorsTitle')}</h2>
          {kinds.length > 0 && (
            <div role="tablist" aria-label={t('social.reactorsTitle')} className="-mx-4 flex gap-1.5 overflow-x-auto px-4 pb-1">
              <TabPill selected={current === 'all'} onClick={() => setTab('all')}>
                {t('social.reactorsAll')} {total}
              </TabPill>
              {kinds.map((kind) => (
                <TabPill key={kind} selected={current === kind} label={t(`reaction.${kind}`)} onClick={() => setTab(kind)}>
                  <span className="text-[18px] leading-none">{REACTION_EMOJI[kind]}</span> {countOf(kind)}
                </TabPill>
              ))}
            </div>
          )}
        </div>
      )}
    >
      {reactors.isError ? (
        <p role="alert" className="m-0 text-caption text-error">{t('social.reactorsFailed')}</p>
      ) : loading ? (
        <PeopleSkeleton count={current === 'all' ? total : countOf(current)} />
      ) : people.length === 0 ? (
        <p className="m-0 text-caption text-ink-muted">{t('social.reactorsEmpty')}</p>
      ) : (
        <ul className="m-0 flex list-none flex-col p-0">
          {people.map((p) => (
            <ReactorRow key={p.person} person={p} only={current === 'all' ? null : current} />
          ))}
        </ul>
      )}
    </Sheet>
  );
}

function TabPill({
  selected,
  label,
  onClick,
  children,
}: {
  selected: boolean;
  label?: string;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={selected}
      aria-label={label}
      onClick={onClick}
      className={`flex h-9 shrink-0 items-center gap-1 rounded-full border border-solid px-3 text-caption ${
        selected ? 'border-brand bg-brand-soft font-bold text-ink' : 'border-line bg-transparent text-ink-muted'
      }`}
    >
      {children}
    </button>
  );
}

// 留言的「誰按了」（17〈留言的愛心〉）：只有愛心一種，所以沒有分頁、每列也不放圖案
export function CommentReactorsSheet({ commentId, count, onClose }: { commentId: string; count: number; onClose: () => void }) {
  const reactors = useQuery({ queryKey: ['comment-reactors', commentId], queryFn: () => loadCommentReactors(commentId), staleTime: 0, gcTime: 0 });
  const people = reactors.data ?? [];
  return (
    <Sheet
      label={t('social.reactorsTitle')}
      onClose={onClose}
      header={() => <h2 className="m-0 px-4 text-card-title font-bold">{t('social.reactorsTitle')}</h2>}
    >
      {reactors.isError ? (
        <p role="alert" className="m-0 text-caption text-error">{t('social.reactorsFailed')}</p>
      ) : reactors.isPending ? (
        <PeopleSkeleton count={count} />
      ) : people.length === 0 ? (
        <p className="m-0 text-caption text-ink-muted">{t('social.reactorsEmpty')}</p>
      ) : (
        <ul className="m-0 flex list-none flex-col p-0">
          {people.map((p) => (
            <ReactorRow key={p.person} person={{ ...p, kinds: [] }} only={null} />
          ))}
        </ul>
      )}
    </Sheet>
  );
}

// 一個人一列。「全部」顯示他按的每一種，單一反應的分頁只顯示那一種；留言的愛心沒有圖案
function ReactorRow({ person, only }: { person: ReactorPerson; only: ReactionKind | null }) {
  const named = person.level !== 'anonymous' && person.userId !== null;
  const avatar = useAvatar(named ? (person.userId ?? undefined) : undefined);
  const kinds = only ? [only] : person.kinds;
  return (
    <li className="flex min-h-12 items-center gap-3 py-1">
      <PersonTap userId={named ? person.userId : null} name={person.name ?? ''} className="flex min-w-0 flex-1 items-center gap-3">
        {named ? (
          <Avatar photo={avatar.data} name={person.name || '?'} size={36} />
        ) : (
          <span aria-hidden="true" className="size-9 shrink-0 rounded-full bg-surface-2" />
        )}
        <span className={`min-w-0 flex-1 truncate text-list ${named ? 'text-ink' : 'text-ink-muted'}`}>
          {named ? person.name : t('social.reactorsAnonymous')}
        </span>
      </PersonTap>
      <span className="flex shrink-0 gap-1 text-[20px] leading-none">
        {kinds.map((k) => (
          <span key={k} role="img" aria-label={t(`reaction.${k}`)}>
            {REACTION_EMOJI[k]}
          </span>
        ))}
      </span>
    </li>
  );
}
