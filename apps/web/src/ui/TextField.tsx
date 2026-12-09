import { useId, type InputHTMLAttributes, type ReactNode, type Ref } from 'react';

// 17 第五節〈輸入框〉：surface 底、1px line 邊、全圓（膠囊）、48px 高；多行可以長高。
// 字級 16px 以上，iPhone 點進去才不會自動放大。標題在上方，14px ink-muted。
const FIELD = 'w-full rounded-full border border-solid border-line bg-surface px-4 text-body text-ink font-[inherit] placeholder:text-ink-muted';

export function TextField({ label, hideLabel, trailing, inputRef, ...rest }: { label: string; hideLabel?: boolean; trailing?: ReactNode; inputRef?: Ref<HTMLInputElement> } & InputHTMLAttributes<HTMLInputElement>) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className={hideLabel ? 'sr-only' : 'text-caption text-ink-muted'}>{label}</label>
      <div className="relative">
        <input id={id} ref={inputRef} className={`${FIELD} h-12 ${trailing ? 'pr-14' : ''}`} {...rest} />
        {trailing && <div className="absolute right-2 top-1/2 -translate-y-1/2">{trailing}</div>}
      </div>
    </div>
  );
}
