import { useEffect, useMemo, useRef, useState } from 'react';
import { FormattedMessage, useIntl } from 'react-intl';
import { useLocation, useNavigate } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { CHAT_MAX_TURNS, CHAT_MAX_USER_CHARS, parseTemperaturePref, type ChatMessage } from '@zhusha/core';
import { Chef } from '../../chef/Chef.tsx';
import { AiCallError, isResumable, type AiError, type ChatConversation } from '../../data/ai.ts';
import { useCurrentKitchen, useMySettings } from '../../data/hooks.ts';
import { IdeaCard } from '../home/IdeaCard.tsx';
import { trackIdea, trackIdeaShown } from '../home/trackIdea.ts';
import { track } from '../../data/track.ts';
import { IdeaSheet } from '../home/IdeaSheet.tsx';
import { renderMarks, viewOfAiIdea, type IdeaView } from '../home/ideaView.ts';
import { ChefBubble, ThinkingRow, UserBubble } from '../../ui/chef-chat/Bubbles.tsx';
import { Composer } from '../../ui/chef-chat/Composer.tsx';
import { Options } from '../../ui/chef-chat/Options.tsx';
import { useContainTouchScroll } from '../../ui/chef-chat/useContainTouchScroll.ts';
import { useVisualViewportFit } from '../../ui/useVisualViewportFit.ts';
import { chatKeys, useChatConversation, useLatestChat, useSendChat } from './useChat.ts';

// 全螢幕的對話頁（17〈對話頁〉、03〈和大廚聊聊〉）。
// 進來的方式：首頁的輸入框（開新的一段）或「接著聊」（state.resume，回到 6 小時內同一個廚房的那一段）。
// 送出後整段回應完成才一次出現；失敗時使用者的話留在畫面上，什麼都沒存，可以再送一次。
export type ChatNav = { resume?: boolean } | null;

export function ChatPage() {
  const intl = useIntl();
  const navigate = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();
  const resume = (location.state as ChatNav)?.resume === true;
  const { kitchen, isPending: kitchenPending } = useCurrentKitchen();
  const settings = useMySettings();
  const tempPref = parseTemperaturePref(settings.data?.temperature_unit);
  const latest = useLatestChat();

  // undefined：還在決定要接著聊哪一段；null：新的一段
  const [convId, setConvId] = useState<string | null | undefined>(resume ? undefined : null);
  const [carryFrom, setCarryFrom] = useState<string | null>(null); // 滿 20 輪的那一段：新的一段從它的條件摘要開始
  const [draft, setDraft] = useState('');
  const [pending, setPending] = useState<string | null>(null);
  const [failed, setFailed] = useState<{ text: string; code: AiError } | null>(null);
  const [open, setOpen] = useState<IdeaView | null>(null);
  const send = useSendChat();
  const bottom = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const [hint, setHint] = useState<string | null>(null); // 這一輪大廚給的「接著說」提示；只留在這個畫面，重開就沒有
  const rootRef = useRef<HTMLDivElement>(null);
  const vv = useVisualViewportFit(rootRef);
  useContainTouchScroll(rootRef);

  useEffect(() => {
    if (convId !== undefined || kitchenPending || !latest.isFetched) return;
    const conv = isResumable(latest.data, kitchen?.id) ? latest.data : null;
    if (conv) queryClient.setQueryData(chatKeys.conversation(conv.id), conv);
    setConvId(conv?.id ?? null);
  }, [convId, kitchenPending, kitchen?.id, latest.isFetched, latest.data, queryClient]);

  const conv = useChatConversation(convId ?? null);
  const messages = conv.data?.messages ?? [];
  const full = (conv.data?.turnCount ?? 0) >= CHAT_MAX_TURNS;
  const loading = convId === undefined || (!!convId && conv.isPending);

  useEffect(() => {
    bottom.current?.scrollIntoView({ block: 'end' });
  }, [messages.length, pending, failed, full, vv]);
  // 進來、新對話、開新的一段之後，游標回到輸入框
  useEffect(() => {
    if (!full) input.current?.focus();
  }, [full, convId]);

  function back() {
    if ((window.history.state as { idx?: number } | null)?.idx) void navigate(-1);
    else void navigate('/', { replace: true });
  }

  function reset(carry: string | null) {
    setConvId(null);
    setCarryFrom(carry);
    setDraft('');
    setPending(null);
    setFailed(null);
    setHint(null);
    send.reset();
    void navigate('.', { replace: true, state: null });
  }

  function sendText(text: string) {
    if (!text || send.isPending || loading || full) return;
    // 產品事件：新的一段第一則算開始；只記第幾輪，不記內容
    if (messages.length === 0) track('chat.start');
    track('chat.message_sent', { turn: Math.min((conv.data?.turnCount ?? 0) + 1, CHAT_MAX_TURNS) });
    setFailed(null);
    setHint(null);
    setPending(text);
    setDraft('');
    send.mutate(
      { message: text, ...(convId ? { conversationId: convId } : carryFrom ? { continueFrom: carryFrom } : {}) },
      {
        onSuccess: (r) => {
          setPending(null);
          if (r.status === 'ok') {
            setConvId(r.conversationId);
            setHint(r.hint);
            setCarryFrom(null);
          } else {
            // 這一段已經滿了（兩台裝置同時送）：重新讀，顯示「開新的一段」
            setDraft(text);
            if (convId) void queryClient.invalidateQueries({ queryKey: chatKeys.conversation(convId) });
          }
        },
        onError: (err) => {
          setPending(null);
          setFailed({ text, code: err instanceof AiCallError ? err.code : 'network' });
          setDraft(text);
        },
      },
    );
  }

  // 最後一則是大廚的、沒有在等回應：選項按鈕（單選點了就送出，多選按「好了」）
  const last = messages.at(-1);
  const idle = !loading && !conv.isError && !pending && !failed && !send.isPending && !full;
  const lastAsk = idle && last?.role === 'chef' ? (last.ask ?? null) : null;

  const unavailableLine = failed ? intl.formatMessage({ id: failed.code === 'rate_limited' ? 'chat.slowDown' : 'chat.unavailable' }) : '';

  return (
    <div
      ref={rootRef}
      className={`mx-auto flex w-full max-w-[560px] flex-col bg-bg ${vv ? 'fixed inset-x-0' : 'h-dvh'}`}
    >
      <header className="flex h-[52px] flex-none items-center border-b border-line px-2">
        <button
          type="button"
          onClick={back}
          aria-label={intl.formatMessage({ id: 'chat.back' })}
          className="grid h-11 w-11 place-items-center border-0 bg-transparent text-[22px] text-ink"
        >
          ‹
        </button>
        <h1 className="m-0 flex-1 text-center font-round text-[17px] font-bold">
          <FormattedMessage id="chat.title" />
        </h1>
        <button type="button" onClick={() => reset(null)} className="h-11 border-0 bg-transparent px-2.5 font-[inherit] text-[15px] text-ink">
          <FormattedMessage id="chat.new" />
        </button>
      </header>

      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-contain px-3 py-4">
        {conv.isError ? (
          <p role="alert" className="m-0 text-caption text-ink-muted">
            <FormattedMessage id="chat.loadError" />
          </p>
        ) : loading ? null : messages.length === 0 && !pending && !failed ? (
          <div className="flex items-start gap-2">
            <Chef size={24} className="flex-none" />
            <p className="m-0 rounded-[4px_14px_14px_14px] bg-chef-soft px-3 py-2.5 font-round text-[16px] leading-normal">
              <FormattedMessage id="chat.empty" />
            </p>
          </div>
        ) : null}

        {messages.map((m) => (
          <Message key={m.id} message={m} conv={conv.data ?? null} tempPref={tempPref} onOpen={(view) => { trackIdea('suggestion.opened', view, 'chat'); setOpen(view); }} />
        ))}
        {lastAsk && <Options key={last?.id} options={lastAsk.options} multi={lastAsk.multi} onPick={sendText} />}

        {pending && (
          <>
            <UserBubble text={pending} />
            <ThinkingRow>
              <FormattedMessage id="chat.thinking" />
            </ThinkingRow>
          </>
        )}
        {failed && (
          <>
            <UserBubble text={failed.text} />
            <ChefBubble mood="quiet" alert>
              {unavailableLine}
            </ChefBubble>
          </>
        )}
        {full && (
          <div className="flex items-start gap-2">
            <Chef size={24} className="flex-none" />
            <div className="flex max-w-[92%] flex-col items-start gap-2.5 rounded-[4px_14px_14px_14px] bg-chef-soft px-3 py-2.5 font-round text-[16px] leading-normal">
              <p className="m-0">
                <FormattedMessage id="chat.limit" />
              </p>
              <button
                type="button"
                onClick={() => reset(convId ?? null)}
                className="h-11 rounded-card border-0 bg-bulb px-4 font-[inherit] text-[15px] font-bold text-ink"
              >
                <FormattedMessage id="chat.limit.new" />
              </button>
            </div>
          </div>
        )}
        <div ref={bottom} />
      </div>

      {!full && (
        <Composer
          inputRef={input}
          value={draft}
          onChange={setDraft}
          onSend={sendText}
          placeholder={hint && !lastAsk ? intl.formatMessage({ id: 'chat.placeholderHint' }, { hint }) : intl.formatMessage({ id: 'chat.placeholder' })}
          maxLength={CHAT_MAX_USER_CHARS}
          readOnly={send.isPending}
          sendDisabled={send.isPending || loading}
        />
      )}

      {open && <IdeaSheet view={open} source="chat" onClose={() => setOpen(null)} />}
    </div>
  );
}

function Message({ message, conv, tempPref, onOpen }: {
  message: ChatMessage;
  conv: ChatConversation | null;
  tempPref: ReturnType<typeof parseTemperaturePref>;
  onOpen: (view: IdeaView) => void;
}) {
  const intl = useIntl();
  const ideas = useMemo(
    () => (message.suggestionId ? (conv?.suggestions.get(message.suggestionId) ?? []).map((i) => viewOfAiIdea(i, tempPref, message.suggestionId)) : []),
    [message.suggestionId, conv, tempPref],
  );
  useEffect(() => {
    for (const view of ideas) trackIdeaShown(view, 'chat');
  }, [ideas]);
  if (message.role === 'user') return <UserBubble text={message.text} />;
  return (
    <>
      <div className="flex max-w-[92%] items-start gap-2">
        <Chef size={24} mood={ideas.length > 0 ? 'idea' : 'normal'} className="flex-none" />
        <div className="rounded-[4px_14px_14px_14px] bg-chef-soft px-3 py-2.5 font-round text-[16px] leading-normal">
          {message.text && <p className="m-0">{renderMarks(message.text, tempPref)}</p>}
          {message.ask && <p className="m-0 mt-1.5">{renderMarks(message.ask.question, tempPref)}</p>}
        </div>
      </div>
      {ideas.length > 0 && (
        <ul aria-label={intl.formatMessage({ id: 'chat.ideasHeading' })} className="m-0 ml-8 flex list-none flex-col gap-2 p-0">
          {ideas.map((view) => (
            <IdeaCard key={view.key} view={view} source="chat" layout="chat" mentioned={conv?.mentioned ?? []} onOpen={() => onOpen(view)} />
          ))}
        </ul>
      )}
    </>
  );
}
