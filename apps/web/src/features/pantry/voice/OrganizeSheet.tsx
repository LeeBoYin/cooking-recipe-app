// 大廚的整理面板（M1c，02 C〈用說的管理食材〉、17〈大廚的整理面板〉）：
// 說一段要更新的事 → 整理卡 → 取消或修改、再補充 → 「就這樣更新」一次套用。關掉就丟掉，不留紀錄。
// 不錄音：請使用者用手機鍵盤的聽寫。AI 不能用時，說的那一則留在畫面上，請改用手動新增與編輯。
import { useEffect, useRef, useState } from 'react';
import { FormattedMessage, useIntl } from 'react-intl';
import { newId, PANTRY_VOICE_MAX_CHARS, PANTRY_VOICE_MAX_TURNS, type PantryProposal, type PantryTurn, type PantryVoiceResponse } from '@zhusha/core';
import { Chef } from '../../../chef/Chef.tsx';
import { organizePantry } from '../../../data/ai.ts';
import { useApplyPantryChanges, useLastZones, useShoppingItems } from '../../../data/hooks.ts';
import type { PantryItem } from '../../../data/pantry.ts';
import { track } from '../../../data/track.ts';
import { Sheet } from '../../../ui/Sheet.tsx';
import { ChefBubble, ThinkingRow, UserBubble } from '../../../ui/chef-chat/Bubbles.tsx';
import { Composer } from '../../../ui/chef-chat/Composer.tsx';
import { Options } from '../../../ui/chef-chat/Options.tsx';
import { Icon } from '../../shell/Icon.tsx';
import { useToast } from '../../shell/Toast.tsx';
import { daysBetween } from '../dates.ts';
import { displayName } from '../labels.ts';
import { autoShopping, changeCount, pruneProposal, stillThereCandidate, toChanges, toCurrent } from './card.ts';
import { ProposalCard } from './ProposalCard.tsx';

type Answer = Pick<PantryVoiceResponse, 'proposal' | 'missing' | 'ask'>;

const capped = (n: number) => Math.min(n, 100); // 產品事件的數量上限
const STILL_THERE = ['pantry.voice.stillThere.yes', 'pantry.voice.stillThere.no'] as const;

export function OrganizeSheet({ kitchenId, items: liveItems, today, onApplied, onClose }: {
  kitchenId: string;
  items: PantryItem[];
  today: string;
  onApplied: (changedIds: string[]) => void;
  onClose: () => void;
}) {
  const intl = useIntl();
  const toast = useToast();
  const apply = useApplyPantryChanges(kitchenId);
  const stillThere = useApplyPantryChanges(kitchenId);
  const lastZones = useLastZones(kitchenId);
  const liveShopping = useShoppingItems(kitchenId).data ?? [];

  // 套用中與套用後（面板收起的動畫）停在按下去時的清單，整理卡不會在眼前變空
  const frozen = useRef({ items: liveItems, shopping: liveShopping });
  const applying = apply.isPending || apply.isSuccess;
  if (!applying) frozen.current = { items: liveItems, shopping: liveShopping };
  const { items, shopping } = frozen.current;

  // 開場：預寫的一句，有放很久的生鮮時順便問一樣
  const [candidate] = useState(() => stillThereCandidate(liveItems, today));
  const opening = intl.formatMessage({ id: 'pantry.voice.opening' });
  const question = candidate
    ? intl.formatMessage({ id: 'pantry.voice.stillThere' }, { name: displayName(candidate), weeks: Math.floor(daysBetween(candidate.added_on, today) / 7) })
    : null;

  // 對話只留成功的往返；第一則是開場白，大廚才看得懂「用完了」指的是什麼
  const [turns, setTurns] = useState<PantryTurn[]>(() => [{ role: 'chef', text: [opening, question].filter(Boolean).join('\n') }]);
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [unchecked, setUnchecked] = useState<Set<string>>(() => new Set());
  const [draft, setDraft] = useState('');
  const [pending, setPending] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);

  const input = useRef<HTMLTextAreaElement>(null);
  const latestReply = useRef<HTMLDivElement>(null);
  const bottom = useRef<HTMLDivElement>(null);
  const ids = useRef(new Map<string, string>()); // 同一列重按「就這樣更新」用同一個 id
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  useEffect(() => {
    if (turns.length > 1) latestReply.current?.scrollIntoView({ block: 'start' });
  }, [turns.length]);
  useEffect(() => {
    if (pending || failed) bottom.current?.scrollIntoView({ block: 'end' });
  }, [pending, failed]);

  const said = turns.filter((x) => x.role === 'user').length;
  const full = said >= PANTRY_VOICE_MAX_TURNS;
  const busy = pending !== null || applying;

  const proposal: PantryProposal | null = answer ? pruneProposal(answer.proposal, items) : null;
  const rows = proposal ? proposal.add.length + proposal.update.length + proposal.remove.length + proposal.shopping.length : 0;
  const auto = proposal ? autoShopping(proposal, unchecked, items, shopping) : [];
  const idFor = (key: string) => {
    const id = ids.current.get(key) ?? newId();
    ids.current.set(key, id);
    return id;
  };
  const ready = proposal ? toChanges(proposal, unchecked, items, lastZones.data ?? {}, idFor) : null;
  const count = ready ? changeCount(ready.counts) : 0;

  async function send(text: string) {
    if (!text || busy || full) return;
    const next: PantryTurn[] = [...turns, { role: 'user', text }];
    setPending(text);
    setFailed(null);
    setDraft('');
    if (input.current) input.current.style.height = 'auto';
    try {
      const r = await organizePantry({ turns: next, lang: intl.locale, current: toCurrent(items), proposal, today });
      if (!alive.current) return;
      const reply = [...[r.reply, r.ask?.question].filter(Boolean).join('\n')].slice(0, PANTRY_VOICE_MAX_CHARS).join('');
      setTurns([...next, { role: 'chef', text: reply }]);
      setAnswer({ proposal: r.proposal, missing: r.missing, ask: r.ask });
    } catch {
      if (!alive.current) return;
      setFailed(text);
      setDraft(text);
    }
    setPending(null);
  }

  // 「還在嗎？」的回答：先記下問過了，再當成一般的話送給大廚
  function answerStillThere(key: (typeof STILL_THERE)[number]) {
    if (!candidate) return;
    stillThere.mutate({ add: [], update: [{ id: candidate.id, still_there_asked_on: today }] });
    void send(intl.formatMessage({ id: `${key}.say` }, { name: displayName(candidate) }));
  }

  function onApply(requestClose: () => void) {
    if (!ready || count === 0) return;
    const { adds, updates, removes, shopping: wanted } = ready.counts;
    apply.mutate(ready.changes, {
      onSuccess: (written) => {
        track('pantry.voice_apply', {
          turns: said,
          adds: capped(adds),
          updates: capped(updates),
          removes: capped(removes),
          shopping: capped(wanted),
        });
        if (adds > 0) track('pantry.add', { method: 'voice', count: capped(adds) });
        if (wanted > 0) track('shopping.add', { method: 'voice', count: capped(wanted) });
        toast(intl.formatMessage({ id: 'pantry.voice.done' }, { count }));
        onApplied(written.filter((i) => i.status === 'active').map((i) => i.id));
        requestClose();
      },
    });
  }

  const label = intl.formatMessage({ id: 'pantry.voice.title' });
  const stillThereLabels = STILL_THERE.map((id) => intl.formatMessage({ id }));
  const asking = answer?.ask && !pending && !failed && !full;

  return (
    <Sheet
      label={label}
      size="tall"
      onClose={onClose}
      header={(requestClose) => (
        <div className="flex flex-none items-center gap-2 border-b border-line-soft px-4 pb-1">
          <Chef size={40} className="flex-none" />
          <h2 className="m-0 min-w-0 flex-1 font-round text-card-title">{label}</h2>
          <button
            type="button"
            onClick={requestClose}
            aria-label={intl.formatMessage({ id: 'pantry.voice.close' })}
            className="flex size-11 shrink-0 items-center justify-center border-0 bg-transparent text-ink"
          >
            <Icon name="close" />
          </button>
        </div>
      )}
      footer={
        full ? (
          <p className="m-0 flex-none border-t border-line-soft px-4 pt-3 pb-[calc(12px+env(safe-area-inset-bottom))] text-caption text-ink-muted">
            <FormattedMessage id="pantry.voice.limit" />
          </p>
        ) : (
          <Composer
            inputRef={input}
            value={draft}
            onChange={setDraft}
            onSend={(text) => void send(text)}
            placeholder={intl.formatMessage({ id: 'pantry.voice.placeholder' })}
            maxLength={PANTRY_VOICE_MAX_CHARS}
            readOnly={busy}
            sendDisabled={busy}
            mic
            outlined
          />
        )
      }
    >
      {(requestClose) => (
        <>
          <ChefBubble>
            <p className="m-0">{opening}</p>
            {question && <p className="m-0 mt-1.5">{question}</p>}
          </ChefBubble>
          {question && said === 0 && !pending && !failed && (
            <Options options={stillThereLabels} onPick={(text) => answerStillThere(STILL_THERE[stillThereLabels.indexOf(text)]!)} />
          )}

          {turns.slice(1).map((turn, i) =>
            turn.role === 'user' ? (
              <UserBubble key={i} text={turn.text} outlined />
            ) : (
              <div key={i} ref={i === turns.length - 2 ? latestReply : undefined} className="flex-none">
                <ChefBubble>
                  <p className="m-0 whitespace-pre-wrap">{turn.text}</p>
                </ChefBubble>
              </div>
            ),
          )}

          {asking && <Options key={turns.length} options={answer.ask!.options} disabled={busy} onPick={(text) => void send(text)} />}

          {proposal && rows + answer!.missing.length > 0 && (
            <>
              <ProposalCard
                proposal={proposal}
                unchecked={unchecked}
                missing={answer!.missing}
                auto={auto}
                items={items}
                lastZones={lastZones.data ?? {}}
                today={today}
                disabled={busy}
                onChange={(p, u) => {
                  setAnswer((a) => a && { ...a, proposal: p });
                  setUnchecked(u);
                }}
              />
              {rows > 0 && (
                <div className="flex flex-none gap-2">
                  {!full && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => input.current?.focus()}
                      className="min-h-12 flex-1 rounded-card border border-line bg-surface font-[inherit] text-body text-ink disabled:opacity-50"
                    >
                      <FormattedMessage id="pantry.voice.more" />
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={busy || count === 0}
                    onClick={() => onApply(requestClose)}
                    className="min-h-12 flex-1 rounded-card border-0 bg-bulb font-[inherit] text-body font-bold text-ink disabled:bg-line disabled:text-ink-muted"
                  >
                    <FormattedMessage id={apply.isPending ? 'pantry.adding' : 'pantry.voice.apply'} />
                  </button>
                </div>
              )}
              {apply.isError && (
                <p role="alert" className="m-0 text-caption text-error"><FormattedMessage id="pantry.error.write" /></p>
              )}
            </>
          )}

          {pending && (
            <>
              <UserBubble text={pending} outlined />
              <ThinkingRow><FormattedMessage id="pantry.voice.thinking" /></ThinkingRow>
            </>
          )}
          {failed && (
            <>
              <UserBubble text={failed} outlined />
              <ChefBubble mood="quiet" alert>
                <p className="m-0"><FormattedMessage id="pantry.voice.unavailable" /></p>
              </ChefBubble>
            </>
          )}
          <div ref={bottom} />
        </>
      )}
    </Sheet>
  );
}
