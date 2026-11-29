// 對話泡泡與選項按鈕：「和大廚聊聊」和食材的整理面板共用（17〈對話頁〉）
import type { ReactNode } from 'react';
import { Chef } from '../../chef/Chef.tsx';
import type { ChefMood } from '../../chef/chef-shape.ts';

// outlined：白底的畫面上（整理面板）加一圈細邊，泡泡才看得出來
export function UserBubble({ text, outlined = false }: { text: string; outlined?: boolean }) {
  return (
    <p className={`m-0 max-w-[78%] self-end whitespace-pre-wrap rounded-[14px_14px_4px_14px] bg-surface px-3 py-2.5 text-[16px] leading-normal ${outlined ? 'border border-line' : ''}`}>
      {text}
    </p>
  );
}

export function ChefBubble({ children, mood = 'normal', alert = false }: { children: ReactNode; mood?: ChefMood; alert?: boolean }) {
  return (
    <div className="flex max-w-[92%] items-start gap-2">
      <Chef size={24} mood={mood} className="flex-none" />
      <div role={alert ? 'alert' : undefined} className="rounded-[4px_14px_14px_14px] bg-chef-soft px-3 py-2.5 font-round text-[16px] leading-normal">
        {children}
      </div>
    </div>
  );
}

export function ThinkingRow({ children }: { children: ReactNode }) {
  return (
    <div role="status" className="flex items-center gap-2">
      <Chef size={24} mood="thinking" blink className="flex-none" />
      <span className="font-round text-[15px] text-ink-muted">{children}</span>
    </div>
  );
}

export const OPTION_BUTTON = 'min-h-11 rounded-full border border-line bg-surface px-4 font-[inherit] text-[15px] text-ink';
