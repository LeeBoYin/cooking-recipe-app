import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { REACTION_EMOJI, REACTION_KINDS, pinnedReaction, type ReactionKind } from '@zhusha/core';
import { loadOnePostSocial, toggleReaction, type PostSocial } from '../../data/social.ts';
import { track } from '../../data/track.ts';
import { t } from '../../i18n/index.ts';
import { Sheet } from '../../ui/Sheet.tsx';
import { ReactorsSheet } from './ReactorsSheet.tsx';
import { Icon } from '../shell/Icon.tsx';
import { useToast } from '../shell/Toast.tsx';
import { vibrate } from '../../ui/vibrate.ts';

export type PostKind = 'cook' | 'wish' | 'member_joined';

export const socialKey = (postId: string) => ['post-social', postId] as const;

// 一則動態的反應與留言數。每張卡片各讀一次（數量小，不必批次）
export function usePostSocial(postId: string) {
  return useQuery({ queryKey: socialKey(postId), queryFn: () => loadOnePostSocial(postId), staleTime: 30_000 });
}

// 要列出的反應：一直在第一個的在最前面，後面是所有有人按過的（人數多的在前，一樣多時照原本的順序），不設上限
export function visibleReactions(social: PostSocial | undefined, pinned: ReactionKind): { kind: ReactionKind; mine: boolean; count: number }[] {
  const byKind = new Map((social?.reactions ?? []).map((r) => [r.kind, r]));
  const others = (social?.reactions ?? []).filter((r) => r.kind !== pinned && r.count > 0).sort((x, y) => y.count - x.count);
  return [pinned, ...others.map((r) => r.kind)].map((kind) => ({
    kind,
    mine: byKind.get(kind)?.mine ?? false,
    count: byKind.get(kind)?.count ?? 0,
  }));
}

function emojiClass(size: number) {
  return `leading-none ${size >= 24 ? 'text-[24px]' : 'text-[20px]'}`;
}

// 17〈反應列〉：32px 高、全圓、1px 邊；自己按過的 brand-soft 底與 brand 邊；可以按的範圍上下延伸到 44px。
// 每個圖案後面接按的人數；有人按過時右邊先是「N 人按了」（點了開誰按了），再是留言數（點了開留言）。
// 圖案全部列出，放不下就往下一行排；右邊那塊接在最後一行的最右邊，放不下再往下一行。
export function ReactionBar({
  postId,
  postKind,
  onOpenComments,
  extra,
}: {
  postId: string;
  postKind: PostKind;
  onOpenComments: () => void;
  // 最右邊多一顆按鈕（朋友分享的想做的「我也想做」）
  extra?: ReactNode;
}) {
  const social = usePostSocial(postId);
  const toast = useToast();
  const queryClient = useQueryClient();
  const [sheet, setSheet] = useState(false);
  const [reactors, setReactors] = useState(false);
  const [popped, setPopped] = useState<ReactionKind | null>(null);
  const target = postKind === 'member_joined' ? 'welcome' : postKind;

  const toggle = useMutation({
    mutationFn: (kind: ReactionKind) => toggleReaction(postId, kind),
    onMutate: async (kind) => {
      vibrate(10);
      await queryClient.cancelQueries({ queryKey: socialKey(postId) });
      const prev = queryClient.getQueryData<PostSocial>(socialKey(postId));
      if (prev) {
        const has = prev.reactions.find((r) => r.kind === kind);
        const reactions = has
          ? has.mine
            ? prev.reactions.flatMap((r) => (r.kind !== kind ? [r] : r.count > 1 ? [{ ...r, count: r.count - 1, mine: false }] : []))
            : prev.reactions.map((r) => (r.kind === kind ? { ...r, count: r.count + 1, mine: true } : r))
          : [...prev.reactions, { kind, count: 1, mine: true }];
        queryClient.setQueryData<PostSocial>(socialKey(postId), { ...prev, reactions });
      }
      return { prev };
    },
    onSuccess: (added, kind) => {
      track('social.reaction', { target, kind, added });
      if (added) setPopped(kind);
    },
    onError: (_e, _k, ctx) => {
      if (ctx?.prev) queryClient.setQueryData(socialKey(postId), ctx.prev);
      toast(t('social.reactFailed'));
    },
    onSettled: () => void queryClient.invalidateQueries({ queryKey: socialKey(postId) }),
  });

  const chips = visibleReactions(social.data, pinnedReaction(postKind));
  const count = social.data?.commentCount ?? 0;

  return (
    <div className="flex flex-wrap items-center gap-x-1.5">
      {chips.map(({ kind, mine, count: n }) => (
        <button
          key={kind}
          type="button"
          aria-pressed={mine}
          aria-label={t(`reaction.${kind}`)}
          onClick={() => toggle.mutate(kind)}
          className="group grid h-11 min-w-8 place-items-center border-0 bg-transparent px-0.5"
        >
          <span
            onAnimationEnd={() => setPopped(null)}
            className={`inline-flex h-8 min-w-8 items-center justify-center gap-1 rounded-full border border-solid px-2 ${
              mine ? 'border-brand bg-brand-soft' : 'border-line bg-transparent'
            } ${popped === kind ? 'reaction-pop' : ''}`}
          >
            <span className={emojiClass(20)}>{REACTION_EMOJI[kind]}</span>
            {n > 0 && <span className={`text-small leading-none ${mine ? 'text-ink' : 'text-ink-muted'}`}>{n}</span>}
          </span>
        </button>
      ))}
      <button
        type="button"
        aria-label={t('social.reactMore')}
        onClick={() => setSheet(true)}
        className="grid h-11 min-w-8 place-items-center border-0 bg-transparent px-0.5 text-ink"
      >
        <span className="grid h-8 min-w-8 place-items-center rounded-full border border-solid border-line px-2">
          <Icon name="plus" size={16} />
        </span>
      </button>
      <div className="ml-auto flex items-center gap-1.5">
        {(social.data?.reactorCount ?? 0) > 0 && (
          <button
            type="button"
            onClick={() => {
              setReactors(true);
              track('social.reactors_opened', { target, of: 'post' });
            }}
            className="h-11 shrink-0 border-0 bg-transparent px-1 text-small text-ink-muted"
          >
            {t('social.reactors', { n: social.data?.reactorCount ?? 0 })}
          </button>
        )}
        <button
          type="button"
          onClick={onOpenComments}
          className="flex h-11 shrink-0 items-center gap-1 border-0 bg-transparent px-1 text-small text-ink-muted"
        >
          <Icon name="comment" size={18} />
          {count > 0 ? t('social.comments', { n: count }) : t('social.commentsZero')}
        </button>
        {extra}
      </div>
      {reactors && <ReactorsSheet postId={postId} onClose={() => setReactors(false)} />}
      {sheet && (
        <ReactionSheet
          mine={new Set((social.data?.reactions ?? []).filter((r) => r.mine).map((r) => r.kind))}
          onPick={(kind) => toggle.mutate(kind)}
          onClose={() => setSheet(false)}
        />
      )}
    </div>
  );
}

// 「＋」：24 個精選反應，自己按過的標起來；點一下按或取消，然後關掉
function ReactionSheet({ mine, onPick, onClose }: { mine: Set<ReactionKind>; onPick: (k: ReactionKind) => void; onClose: () => void }) {
  return (
    <Sheet label={t('social.reactTitle')} onClose={onClose}>
      {(close) => (
        <div className="flex flex-col gap-3">
          <h2 className="m-0 text-card-title font-bold">{t('social.reactTitle')}</h2>
          <div className="grid grid-cols-4 gap-1">
            {REACTION_KINDS.map((kind) => (
              <button
                key={kind}
                type="button"
                aria-pressed={mine.has(kind)}
                aria-label={t(`reaction.${kind}`)}
                onClick={() => {
                  onPick(kind);
                  close();
                }}
                className={`grid min-h-14 place-items-center rounded-card border border-solid p-1 text-ink ${
                  mine.has(kind) ? 'border-brand bg-brand-soft' : 'border-transparent bg-transparent'
                }`}
              >
                <span className="text-[28px] leading-none">{REACTION_EMOJI[kind]}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </Sheet>
  );
}
