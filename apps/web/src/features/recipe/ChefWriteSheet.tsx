// 和大廚一起寫的面板（M1d-4，02 A、17〈食譜編輯頁〉）：說一段 → 大廚直接改編輯頁 → 一次問一個容易忘的地方。
// 每一輪可以復原（只有最近一輪）。不錄音：用手機鍵盤的聽寫。關掉就丟掉對話；大廚還在回的那一輪不套用。
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { FormattedMessage, useIntl } from 'react-intl';
import { RECIPE_CHAT_USER_MAX_CHARS } from '@zhusha/core';
import { track } from '../../data/track.ts';
import { Sheet } from '../../ui/Sheet.tsx';
import { ChefBubble, ThinkingRow, UserBubble } from '../../ui/chef-chat/Bubbles.tsx';
import { Composer } from '../../ui/chef-chat/Composer.tsx';
import { Options } from '../../ui/chef-chat/Options.tsx';
import { Icon } from '../shell/Icon.tsx';
import { chatTurns, askRemaining, EMPTY_CHAT, isFull, skipAsk, turnDone, turnFailed, turnUndone, type ChatLine, type ChatState } from './chefChat.ts';
import type { EditorForm } from './model.ts';
import type { ChefSnapshot, ChefTurnInput, ChefTurnResult } from './useRecipeEditor.ts';

export function ChefWriteSheet({ route, form, onTurn, onUndo, onChanged, onClose }: {
  route: 'dictate' | 'chat'; // 下一句走哪個任務
  form: EditorForm;
  onTurn: (input: ChefTurnInput, alive: () => boolean) => Promise<ChefTurnResult | null>;
  onUndo: (before: ChefSnapshot) => void;
  onChanged: (target: string | null) => void;
  onClose: () => void;
}) {
  const intl = useIntl();
  const [chat, setChat] = useState<ChatState>(EMPTY_CHAT);
  const [draft, setDraft] = useState('');
  const [pending, setPending] = useState<{ text: string; route: 'dictate' | 'chat' } | null>(null);
  const snapshot = useRef<ChefSnapshot | null>(null); // 最近一輪之前的內容
  const sending = useRef(false); // 連點兩下只送一次
  const closed = useRef(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const bottom = useRef<HTMLDivElement>(null);

  // 打開就把游標放進輸入列（iPhone 要在點擊的當下對焦才會跳出鍵盤，所以用 layout effect）
  useLayoutEffect(() => {
    closed.current = false;
    input.current?.focus({ preventScroll: true });
    return () => {
      closed.current = true;
    };
  }, []);

  // 只捲面板自己的訊息區，不能用 scrollIntoView：會打斷後面編輯頁的捲動
  useEffect(() => {
    const body = bottom.current?.parentElement;
    if (body) body.scrollTop = body.scrollHeight;
  }, [chat.lines.length, pending]);

  const full = isFull(chat);
  const busy = pending !== null;

  async function send(text: string, how: 'option' | 'text') {
    if (!text || sending.current || full) return;
    sending.current = true;
    const answering = chat.current;
    setPending({ text, route });
    setDraft('');
    if (input.current) input.current.style.height = 'auto';
    const result = await onTurn({ text, turns: chatTurns(chat, text), asked: chat.asked, askRemaining: askRemaining(chat) }, () => !closed.current);
    sending.current = false;
    if (!result) return;
    setPending(null);
    if (result.status === 'unavailable') {
      track('recipe.chat_turn', { result: 'unavailable', changeCount: 0 });
      setChat(turnFailed(chat, text, result.route, result.gaps));
      return;
    }
    const reply = result.reply || intl.formatMessage({ id: 'chefWrite.filled' });
    const next = turnDone(chat, { text, reply, changeCount: result.changeCount, asks: result.asks }, result.form);
    snapshot.current = result.before;
    setChat(next);
    if (answering) track('recipe.chat_answer', { topic: answering.topic, how });
    track('recipe.chat_turn', {
      result: result.changeCount > 0 ? 'changed' : 'no_change',
      changeCount: Math.min(result.changeCount, 30),
      ...(next.current ? { askTopic: next.current.topic } : {}),
    });
    onChanged(result.target);
  }

  function skip() {
    if (!chat.current || sending.current) return;
    track('recipe.chat_answer', { topic: chat.current.topic, how: 'skip' });
    setChat(skipAsk(chat, form));
  }

  function undo() {
    const before = snapshot.current;
    if (!before || chat.undoable === null || sending.current) return;
    snapshot.current = null;
    onUndo(before);
    setChat(turnUndone(chat, before.form));
    track('recipe.chat_undo');
  }

  function line(l: ChatLine, i: number) {
    switch (l.kind) {
      case 'user':
        return <UserBubble key={i} text={l.text} outlined />;
      case 'question':
        return (
          <ChefBubble key={i}>
            <p className="m-0">{l.text}</p>
          </ChefBubble>
        );
      case 'reply':
        return (
          <div key={i} className="flex flex-none flex-col gap-1">
            <ChefBubble>
              <p className="m-0 whitespace-pre-wrap">{l.text}</p>
            </ChefBubble>
            {l.changeCount > 0 && (
              <div className="ml-8 flex min-h-11 items-center gap-1 text-caption text-ink-muted">
                <FormattedMessage id="chefWrite.changed" values={{ count: l.changeCount }} />
                {chat.reverted.includes(l.round) ? (
                  <span role="status">
                    ・<FormattedMessage id="chefWrite.undone" />
                  </span>
                ) : (
                  chat.undoable === l.round && (
                    <>
                      <span aria-hidden="true">・</span>
                      <button type="button" disabled={busy} onClick={undo} className="min-h-11 min-w-11 border-0 bg-transparent px-1 text-caption font-bold font-[inherit] text-bulb disabled:opacity-50">
                        <FormattedMessage id="chefWrite.undo" />
                      </button>
                    </>
                  )
                )}
              </div>
            )}
          </div>
        );
      case 'unavailable':
        return (
          <div key={i} className="flex flex-none flex-col gap-1">
            <ChefBubble mood="quiet" alert>
              <p className="m-0"><FormattedMessage id={`chefWrite.unavailable.${l.route}`} /></p>
            </ChefBubble>
            {l.gaps.length > 0 && (
              <p className="m-0 ml-8 text-caption text-ink-muted">
                <FormattedMessage id="chefWrite.gaps" values={{ items: l.gaps.map((g) => intl.formatMessage({ id: `chefWrite.gap.${g}` })).join('、') }} />
              </p>
            )}
          </div>
        );
      case 'limit':
        return (
          <ChefBubble key={i}>
            <p className="m-0"><FormattedMessage id="chefWrite.limit" /></p>
          </ChefBubble>
        );
    }
  }

  const title = intl.formatMessage({ id: 'chefWrite.title' });

  return (
    <Sheet
      label={title}
      size="half"
      onClose={onClose}
      onClosing={() => {
        closed.current = true;
      }}
      header={(requestClose) => (
        <div className="flex flex-none items-center gap-2 border-b border-line-soft px-4 pb-1">
          <h2 className="m-0 min-w-0 flex-1 font-round text-card-title">{title}</h2>
          <button
            type="button"
            onClick={requestClose}
            aria-label={intl.formatMessage({ id: 'chefWrite.done' })}
            className="grid size-11 flex-none place-items-center rounded-full border-0 bg-bulb-soft p-0 text-ink"
          >
            <Icon name="check" />
          </button>
        </div>
      )}
      footer={
        full ? undefined : (
          <Composer
            inputRef={input}
            value={draft}
            onChange={setDraft}
            onSend={(text) => void send(text, 'text')}
            placeholder={intl.formatMessage({ id: chat.rounds === 0 && route === 'dictate' ? 'chefWrite.placeholder.first' : 'chefWrite.placeholder.next' })}
            maxLength={RECIPE_CHAT_USER_MAX_CHARS}
            readOnly={busy}
            sendDisabled={busy}
            outlined
          />
        )
      }
    >
      {chat.lines.map(line)}
      {chat.current && !busy && !full && (
        <Options key={chat.asked.length} options={chat.current.options} onPick={(text) => void send(text, 'option')} onSkip={skip} />
      )}
      {pending && (
        <>
          <UserBubble text={pending.text} outlined />
          <ThinkingRow><FormattedMessage id={`chefWrite.thinking.${pending.route}`} /></ThinkingRow>
        </>
      )}
      <div ref={bottom} />
    </Sheet>
  );
}
