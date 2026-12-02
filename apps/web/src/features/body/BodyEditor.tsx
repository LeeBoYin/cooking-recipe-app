import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { t } from '../../i18n/index.ts';
import { Icon } from '../shell/Icon.tsx';
import { continueList, lineKind, toggleLine, type ListKind } from './listEdit.ts';

// 把輸入框的內容換成 next：只選取不一樣的那一段，用 execCommand 插入或刪除。回傳有沒有成功
function applyNative(el: HTMLTextAreaElement, next: string): boolean {
  const prev = el.value;
  let head = 0;
  const max = Math.min(prev.length, next.length);
  while (head < max && prev[head] === next[head]) head++;
  let tail = 0;
  while (tail < max - head && prev[prev.length - 1 - tail] === next[next.length - 1 - tail]) tail++;
  const inserted = next.slice(head, next.length - tail);
  try {
    el.setSelectionRange(head, prev.length - tail);
    const ok = inserted === '' ? document.execCommand('delete') : document.execCommand('insertText', false, inserted);
    return ok && el.value === next;
  } catch {
    return false;
  }
}

// 做法和心得的輸入框：原生 textarea（注音選字、用說的都最穩），聚焦時上方一列小工具列「列點」「編號」，
// 在清單行按換行自動接下一項（17 第五節〈內文格式〉）。
export function BodyEditor(props: {
  id: string;
  value: string;
  onChange: (v: string) => void;
  maxLength: number;
  placeholder: string;
  // 輸入框右下角的按鈕（用說的）
  corner?: ReactNode;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const pendingCaret = useRef<number | null>(null);
  const [focused, setFocused] = useState(false);
  const [caret, setCaret] = useState(0);

  // 程式改了內容後把游標放回該去的位置
  useLayoutEffect(() => {
    const el = ref.current;
    if (el && pendingCaret.current !== null) {
      el.setSelectionRange(pendingCaret.current, pendingCaret.current);
      setCaret(pendingCaret.current);
      pendingCaret.current = null;
    }
  }, [props.value]);

  // 套用清單編輯的結果。先用 execCommand 在輸入框裡「打」出差異，這樣會進瀏覽器原生的復原堆疊；
  // 不支援或沒成功時才退回用 React 狀態改值（原生復原會斷掉）。
  const apply = (r: { value: string; caret: number }) => {
    const el = ref.current;
    if (el && el.value === props.value && applyNative(el, r.value)) {
      el.setSelectionRange(r.caret, r.caret);
      setCaret(r.caret);
      return;
    }
    pendingCaret.current = r.caret;
    props.onChange(r.value);
  };

  const current = lineKind(props.value, caret);
  const toggle = (kind: ListKind) => {
    const el = ref.current;
    apply(toggleLine(props.value, el ? el.selectionStart : caret, kind));
  };

  const BUTTON =
    'flex h-9 items-center gap-1 rounded-tag border-0 px-3 font-[inherit] text-small aria-pressed:bg-brand aria-pressed:text-on-brand';

  return (
    <div className="relative flex flex-col">
      {focused && (
        <div role="toolbar" aria-label={t('body.toolbar')} className="mb-1 flex h-9 gap-2 bg-surface">
          {(['bullet', 'number'] as const).map((kind) => (
            <button
              key={kind}
              type="button"
              aria-pressed={current === kind}
              // 先於輸入框失焦：不收鍵盤、不丟掉游標位置
              onPointerDown={(e) => e.preventDefault()}
              onClick={() => toggle(kind)}
              className={`${BUTTON} ${current === kind ? '' : 'bg-surface-2 text-ink'}`}
            >
              <Icon name={kind === 'bullet' ? 'listBullet' : 'listNumber'} size={18} />
              {t(kind === 'bullet' ? 'body.bullet' : 'body.number')}
            </button>
          ))}
        </div>
      )}
      <textarea
        ref={ref}
        id={props.id}
        className="min-h-36 w-full resize-y rounded-card border border-solid border-line bg-surface px-3 py-3 pr-12 text-body text-ink font-[inherit] placeholder:text-ink-muted"
        value={props.value}
        maxLength={props.maxLength}
        placeholder={props.placeholder}
        onChange={(e) => {
          props.onChange(e.target.value);
          setCaret(e.target.selectionStart);
        }}
        onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onKeyDown={(e) => {
          // 注音、手寫選字時的 Enter 是確認選字，不能當換行（iOS 的 keyCode 229 也是）
          if (e.key !== 'Enter' || e.nativeEvent.isComposing || e.keyCode === 229) return;
          if (e.shiftKey || e.altKey || e.ctrlKey || e.metaKey) return;
          const el = e.currentTarget;
          if (el.selectionStart !== el.selectionEnd) return;
          const r = continueList(props.value, el.selectionStart);
          if (!r) return;
          e.preventDefault();
          apply(r);
        }}
      />
      {props.corner}
    </div>
  );
}
