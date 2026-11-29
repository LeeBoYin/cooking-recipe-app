// 大廚問問題時的選項按鈕（17〈對話頁〉〈大廚的對話元件（共用）〉）：
// 單選點了就送出；多選先勾，按「好了」一起送出；給了 onSkip 時最後多一顆虛線邊的「略過」。
// 換一個問題時由呼叫端換 key，勾過的才會清掉。
import { useState } from 'react';
import { FormattedMessage, useIntl } from 'react-intl';

const OPTION_BUTTON = 'min-h-11 rounded-full border border-line bg-surface px-4 font-[inherit] text-[15px] text-ink';

export function Options({ options, multi = false, disabled = false, onPick, onSkip }: {
  options: readonly string[];
  multi?: boolean;
  disabled?: boolean;
  onPick: (text: string) => void; // 多選時是勾起來的幾個，用「、」接在一起
  onSkip?: () => void;
}) {
  const intl = useIntl();
  const [picked, setPicked] = useState<string[]>([]);
  return (
    <div role="group" aria-label={intl.formatMessage({ id: 'chat.optionsLabel' })} className="ml-8 flex flex-col items-start gap-2">
      {multi && (
        <span className="text-caption text-ink-muted">
          <FormattedMessage id="chat.optionsMultiHint" />
        </span>
      )}
      <div className="flex flex-wrap gap-2">
        {options.map((option) => {
          const on = picked.includes(option);
          return (
            <button
              key={option}
              type="button"
              disabled={disabled}
              aria-pressed={multi ? on : undefined}
              onClick={() => (multi ? setPicked((p) => (on ? p.filter((x) => x !== option) : [...p, option])) : onPick(option))}
              className={`${OPTION_BUTTON} ${on ? '!border-bulb !bg-bulb' : ''}`}
            >
              {option}
            </button>
          );
        })}
        {multi && (
          <button
            type="button"
            disabled={disabled || picked.length === 0}
            onClick={() => onPick(picked.join('、'))}
            className="min-h-11 rounded-full border-0 bg-bulb px-4 font-[inherit] text-[15px] font-bold text-ink disabled:bg-line"
          >
            <FormattedMessage id="chat.optionsDone" />
          </button>
        )}
        {onSkip && (
          <button type="button" disabled={disabled} onClick={onSkip} className={`${OPTION_BUTTON} !border-dashed !text-ink-muted`}>
            <FormattedMessage id="chat.optionsSkip" />
          </button>
        )}
      </div>
    </div>
  );
}
