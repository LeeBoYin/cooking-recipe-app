import { useId, type InputHTMLAttributes, type TextareaHTMLAttributes } from 'react';

// 17 第五節〈輸入框〉：surface 底、1px line 邊、圓角 10px、48px 高；多行可以長高。
// 字級 16px 以上，iPhone 點進去才不會自動放大。標題在上方，14px ink-muted。
const FIELD = 'w-full rounded-card border border-solid border-line bg-surface px-3 text-body text-ink font-[inherit] placeholder:text-ink-muted';

export function TextField({ label, ...rest }: { label: string } & InputHTMLAttributes<HTMLInputElement>) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-caption text-ink-muted">{label}</label>
      <input id={id} className={`${FIELD} h-12`} {...rest} />
    </div>
  );
}

export function TextArea({ label, ...rest }: { label: string } & TextareaHTMLAttributes<HTMLTextAreaElement>) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-caption text-ink-muted">{label}</label>
      <textarea id={id} className={`${FIELD} min-h-24 resize-y py-3`} {...rest} />
    </div>
  );
}
