// 對話的輸入列：可以長高的輸入框＋送出鈕（17〈大廚的對話元件（共用）〉）
import type { FormEvent, Ref } from 'react';
import { FormattedMessage, useIntl } from 'react-intl';
import { Icon } from '../../features/shell/Icon.tsx';

export function Composer({ inputRef, value, onChange, onSend, placeholder, maxLength, readOnly = false, sendDisabled = false, mic = false, outlined = false }: {
  inputRef?: Ref<HTMLTextAreaElement>;
  value: string;
  onChange: (value: string) => void;
  onSend: (text: string) => void; // 去掉頭尾空白的內容；沒有字時不呼叫
  placeholder: string;
  maxLength: number;
  readOnly?: boolean;
  sendDisabled?: boolean;
  mic?: boolean; // 沒有字時，送出鈕換成麥克風：按了打開鍵盤，用鍵盤上的聽寫說
  outlined?: boolean; // 白底的面板上（整理面板）：輸入框加一圈細邊
}) {
  const intl = useIntl();
  const text = value.trim();
  const showMic = mic && !text;

  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (text) onSend(text);
    else e.currentTarget.querySelector('textarea')?.focus();
  }

  return (
    <form
      onSubmit={submit}
      className={`flex flex-none items-end gap-2 border-t px-3 pt-2 pb-[calc(8px+env(safe-area-inset-bottom))] ${outlined ? 'border-line-soft' : 'border-line bg-bg'}`}
    >
      <label className="flex-1">
        <span className="sr-only">
          <FormattedMessage id="chat.messageLabel" />
        </span>
        <textarea
          ref={inputRef}
          rows={1}
          value={value}
          maxLength={maxLength}
          readOnly={readOnly}
          onChange={(e) => onChange(e.target.value)}
          onInput={(e) => {
            const el = e.currentTarget;
            el.style.height = 'auto';
            el.style.height = `${Math.min(el.scrollHeight, 144)}px`;
          }}
          placeholder={placeholder}
          className={`block max-h-36 min-h-11 w-full resize-none overscroll-contain rounded-card px-3 font-[inherit] text-[16px] leading-normal text-ink placeholder:text-ink-muted read-only:opacity-60 ${outlined ? 'border border-line bg-bg py-[10px]' : 'border-0 bg-surface py-[11px]'}`}
        />
      </label>
      <button
        type="submit"
        disabled={sendDisabled || (!mic && !text)}
        aria-label={intl.formatMessage({ id: showMic ? 'dictation.open' : 'chat.send' })}
        className="grid size-11 flex-none place-items-center rounded-full border-0 bg-bulb p-0 text-ink disabled:bg-line"
      >
        {showMic ? (
          <Icon name="mic" size={22} />
        ) : (
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M12 19V5M5 12l7-7 7 7" />
          </svg>
        )}
      </button>
    </form>
  );
}
