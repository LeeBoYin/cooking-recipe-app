import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { REACTION_EMOJI, REACTION_CHOICES, pinnedReaction, type ReactionKind } from '@zhusha/core';
import { toggleReaction, type PostSocial } from '../../data/social.ts';
import { track } from '../../data/track.ts';
import { t } from '../../i18n/index.ts';
import { Sheet } from '../../ui/Sheet.tsx';
import { ReactorsSheet } from './ReactorsSheet.tsx';
import { feedSocialQueryOptions, socialKey, socialQueryOptions } from './socialQueries.ts';
import { Icon } from '../shell/Icon.tsx';
import { useToast } from '../shell/Toast.tsx';
import { floatBurst } from '../../ui/floatBurst.ts';
import { vibrate } from '../../ui/vibrate.ts';

export type PostKind = 'cook' | 'wish' | 'member_joined';

// 一則動態的反應與留言數。動態這類一次列很多則的清單，在載入那一頁時就用一次 post_social 批次放進快取
// （socialQueries.ts 的 primeSocial），這裡讀到的是現成的；快取沒有時（單一動態頁、被 invalidate）才自己讀一則。
// inFeed：動態卡片上，回到 App 或重新掛上時不各自重讀，交給動態整批更新（feedSocialQueryOptions）
export function usePostSocial(postId: string, inFeed = false) {
  return useQuery(inFeed ? feedSocialQueryOptions(postId) : socialQueryOptions(postId));
}

// 要列出的反應：所有有人按過的，人數多的在前，不設上限；預設的那個沒人按也列出，一樣多時排在前面。
// keepOrder：照這個順序排、新的接在後面（自己剛按過時用，按鈕才不會從手指下跑掉）
export function visibleReactions(
  social: PostSocial | undefined,
  pinned: ReactionKind,
  keepOrder?: ReactionKind[] | null,
): { kind: ReactionKind; mine: boolean; count: number }[] {
  const byKind = new Map((social?.reactions ?? []).map((r) => [r.kind, r]));
  const countOf = (kind: ReactionKind) => byKind.get(kind)?.count ?? 0;
  const others = (social?.reactions ?? []).filter((r) => r.kind !== pinned && r.count > 0).map((r) => r.kind);
  const kinds = [pinned, ...others].sort((x, y) => countOf(y) - countOf(x));
  const ordered = keepOrder
    ? [...keepOrder.filter((k) => kinds.includes(k)), ...kinds.filter((k) => !keepOrder.includes(k))]
    : kinds;
  return ordered.map((kind) => ({
    kind,
    mine: byKind.get(kind)?.mine ?? false,
    count: countOf(kind),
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
  inFeed = false,
}: {
  postId: string;
  postKind: PostKind;
  onOpenComments: () => void;
  // 最右邊多一顆按鈕（朋友分享的想做的「我也想做」）
  extra?: ReactNode;
  // 在動態卡片上：快取交給動態整批更新（見 usePostSocial）
  inFeed?: boolean;
}) {
  const social = usePostSocial(postId, inFeed);
  const toast = useToast();
  const queryClient = useQueryClient();
  const [sheet, setSheet] = useState(false);
  const [reactors, setReactors] = useState(false);
  const [popped, setPopped] = useState<ReactionKind | null>(null);
  // 自己按過之後，這張卡片還在畫面上時順序不變；下次打開才照人數重排
  const [order, setOrder] = useState<ReactionKind[] | null>(null);
  // 每個圖案的按鈕：加上去時從那顆往上冒
  const chipRefs = useRef(new Map<ReactionKind, HTMLElement>());
  // 從「＋」選的新反應，按鈕要等樂觀更新後下一次繪製才會出現；先記著，按鈕出現（量得到位置）再放動畫
  const pendingBurst = useRef<{ kind: ReactionKind; at: number } | null>(null);
  const target = postKind === 'member_joined' ? 'welcome' : postKind;

  const toggle = useMutation({
    mutationFn: (kind: ReactionKind) => toggleReaction(postId, kind),
    onMutate: async (kind) => {
      await queryClient.cancelQueries({ queryKey: socialKey(postId) });
      const prev = queryClient.getQueryData<PostSocial>(socialKey(postId));
      if (prev) {
        const has = prev.reactions.find((r) => r.kind === kind);
        const reactions = has
          ? has.mine
            ? prev.reactions.flatMap((r) => (r.kind !== kind ? [r] : r.count > 1 ? [{ ...r, count: r.count - 1, mine: false }] : []))
            : prev.reactions.map((r) => (r.kind === kind ? { ...r, count: r.count + 1, mine: true } : r))
          : [...prev.reactions, { kind, count: 1, mine: true }];
        // 「N 人按了」算的是按過任何反應的人：自己第一個反應加上去 +1、最後一個拿掉 −1
        const hadAny = prev.reactions.some((r) => r.mine);
        const hasAny = reactions.some((r) => r.mine);
        const reactorCount = Math.max(0, prev.reactorCount + (hasAny === hadAny ? 0 : hasAny ? 1 : -1));
        queryClient.setQueryData<PostSocial>(socialKey(postId), { ...prev, reactions, reactorCount });
      }
      return { prev };
    },
    onSuccess: (added, kind) => {
      track('social.reaction', { target, kind, added });
    },
    onError: (_e, _k, ctx) => {
      if (ctx?.prev) queryClient.setQueryData(socialKey(postId), ctx.prev);
      toast(t('social.reactFailed'));
    },
    onSettled: () => void queryClient.invalidateQueries({ queryKey: socialKey(postId) }),
  });

  const chips = visibleReactions(social.data, pinnedReaction(postKind), order);
  const react = (kind: ReactionKind) => {
    setOrder(chips.map((c) => c.kind));
    // 動畫與震動在按下的當下就放，不等伺服器回應；失敗時 onError 把數字改回來
    vibrate(10);
    if (!chips.find((c) => c.kind === kind)?.mine) {
      setPopped(kind);
      const chip = chipRefs.current.get(kind);
      if (chip) floatBurst(chip, REACTION_EMOJI[kind]);
      else pendingBurst.current = { kind, at: Date.now() };
    }
    toggle.mutate(kind);
  };
  // 每次繪製後檢查：等的那顆按鈕出現了就從它冒出來；超過 2 秒還沒出現（例如更新失敗）就放棄，不從別處亂冒
  useLayoutEffect(() => {
    const pending = pendingBurst.current;
    if (!pending) return;
    const chip = chipRefs.current.get(pending.kind);
    if (chip) floatBurst(chip, REACTION_EMOJI[pending.kind]);
    if (chip || Date.now() - pending.at > 2000) pendingBurst.current = null;
  });
  const count = social.data?.commentCount ?? 0;

  return (
    <div className="flex flex-wrap items-center gap-x-1.5">
      {chips.map(({ kind, mine, count: n }) => (
        <button
          key={kind}
          type="button"
          aria-pressed={mine}
          aria-label={t(`reaction.${kind}`)}
          onClick={() => react(kind)}
          className="group grid h-11 min-w-8 place-items-center border-0 bg-transparent px-0.5"
        >
          <span
            ref={(el) => {
              if (el) chipRefs.current.set(kind, el);
              else chipRefs.current.delete(kind);
            }}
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
      {reactors && social.data && <ReactorsSheet postId={postId} social={social.data} onClose={() => setReactors(false)} />}
      {sheet && (
        <ReactionSheet
          mine={new Set((social.data?.reactions ?? []).filter((r) => r.mine).map((r) => r.kind))}
          onPick={react}
          onClose={() => setSheet(false)}
        />
      )}
    </div>
  );
}

// 「＋」：精選的反應，自己按過的標起來；點一下按或取消，然後關掉
function ReactionSheet({ mine, onPick, onClose }: { mine: Set<ReactionKind>; onPick: (k: ReactionKind) => void; onClose: () => void }) {
  return (
    <Sheet label={t('social.reactTitle')} onClose={onClose}>
      {(close) => (
        <div className="flex flex-col gap-3">
          <h2 className="m-0 text-card-title font-bold">{t('social.reactTitle')}</h2>
          <div className="grid grid-cols-4 gap-1">
            {REACTION_CHOICES.map((kind) => (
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
