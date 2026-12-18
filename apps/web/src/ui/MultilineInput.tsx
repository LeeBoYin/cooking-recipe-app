import { useId, useLayoutEffect, useRef, type ReactNode } from 'react';
import { fitHeight } from './autoGrow.ts';
import { continueList, lineCountChanged, renumberLists } from './listEdit.ts';

const MIN_HEIGHT = 96;
const MAX_HEIGHT = 480;

// 最近的可捲動祖先；找不到就是整個頁面（window）
function nearestScroller(el: HTMLElement): HTMLElement | null {
  for (let p = el.parentElement; p && p !== document.body && p !== document.documentElement; p = p.parentElement) {
    const o = getComputedStyle(p).overflowY;
    if ((o === 'auto' || o === 'scroll') && p.scrollHeight > p.clientHeight) return p;
  }
  return null;
}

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

// 共用的多行輸入框（17 第五節）：原生 textarea（注音選字最穩），沒有工具列；
// 隨內容長高、在清單行按換行自動接下一項（02 A〈內文格式〉）、可以帶字數上限。
export function MultilineInput(props: {
  id?: string;
  label?: string;
  // 沒有可見的標題時，給讀屏軟體的名稱
  ariaLabel?: string;
  value: string;
  onChange: (v: string) => void;
  maxLength: number;
  placeholder: string;
  // 輸入框右下角可以放的元素（目前沒人用）
  corner?: ReactNode;
  // 輸入框裡最右邊的 icon button（例：留言的送出）；輸入框右邊留白跟著加大
  trailing?: ReactNode;
  // 最小高度（預設 96px；留言用單行的高度）
  minHeight?: number;
  // 最大高度（預設 480px）；超過就在框裡捲動
  maxHeight?: number;
  // 掛載時直接聚焦（游標在最後面）；iPhone 要在點擊當下聚焦才會出鍵盤
  autoFocus?: boolean;
  // 發紀錄、編輯紀錄用：圓角和卡片一樣（10px），其他地方維持 24px
  cardRadius?: boolean;
}) {
  const autoId = useId();
  const id = props.id ?? autoId;
  const ref = useRef<HTMLTextAreaElement>(null);
  const pendingCaret = useRef<number | null>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (props.autoFocus && el) el.setSelectionRange(el.value.length, el.value.length);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 程式改了內容後把游標放回該去的位置
  useLayoutEffect(() => {
    const el = ref.current;
    if (el && pendingCaret.current !== null) {
      el.setSelectionRange(pendingCaret.current, pendingCaret.current);
      pendingCaret.current = null;
    }
  }, [props.value]);

  // 隨內容長高。量 scrollHeight 要先把高度設成 auto，那一瞬間頁面變短，瀏覽器會把捲動位置往上夾；
  // 所以先記下捲動容器的位置，設完高度馬上還原，而且高度沒變就不重設
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const scroller = nearestScroller(el);
    const top = scroller ? scroller.scrollTop : window.scrollY;
    const prev = el.style.height;
    el.style.height = 'auto';
    // scrollHeight 不含邊框，border-box 要補上
    const border = el.offsetHeight - el.clientHeight;
    const next = `${fitHeight(el.scrollHeight + border, props.minHeight ?? MIN_HEIGHT, props.maxHeight ?? MAX_HEIGHT)}px`;
    el.style.height = next === prev ? prev : next;
    if (scroller) scroller.scrollTop = top;
    else window.scrollTo(window.scrollX, top);
    // 面板裡在最後面打字：瀏覽器只捲到游標，框底和送出鈕會留在鍵盤工具列後面，補捲到整個框底。
    // 長高之後才變得能捲的面板也要算，所以重新找一次捲動容器
    const panel = nearestScroller(el);
    if (!panel || el !== document.activeElement || el.selectionStart !== el.value.length) return;
    const over = el.getBoundingClientRect().bottom - panel.getBoundingClientRect().bottom;
    if (over > 0) panel.scrollTop += over + 4;
  }, [props.value, props.minHeight, props.maxHeight]);

  // 換行、刪行、貼上、剪下之後把編號排好。排在這一次輸入結束後做（execCommand 不能在另一個 execCommand 裡面跑）；
  // 是另一步復原，復原時（history…）不重排
  const renumberAfter = (el: HTMLTextAreaElement, native: Event) => {
    const e = native as InputEvent;
    if (e.isComposing || e.inputType?.startsWith('history') || !lineCountChanged(props.value, el.value)) return;
    queueMicrotask(() => {
      const r = renumberLists(el.value, el.selectionStart);
      if (r.value === el.value || r.value.length > props.maxLength) return;
      if (applyNative(el, r.value)) {
        el.setSelectionRange(r.caret, r.caret);
        return;
      }
      pendingCaret.current = r.caret;
      props.onChange(r.value);
    });
  };

  // 套用清單編輯的結果。先用 execCommand 在輸入框裡「打」出差異，這樣會進瀏覽器原生的復原堆疊；
  // 不支援或沒成功時才退回用 React 狀態改值（原生復原會斷掉）。
  const apply = (r: { value: string; caret: number }) => {
    const el = ref.current;
    if (el && el.value === props.value && applyNative(el, r.value)) {
      el.setSelectionRange(r.caret, r.caret);
      return;
    }
    pendingCaret.current = r.caret;
    props.onChange(r.value);
  };

  return (
    <div className="flex flex-col gap-1">
      {props.label && <label htmlFor={id} className="text-caption text-ink-muted">{props.label}</label>}
      <div className="relative flex flex-col">
      <textarea
        ref={ref}
        id={id}
        className={`w-full resize-none overflow-y-auto ${props.cardRadius ? 'rounded-card' : 'rounded-[24px]'} border border-solid border-line bg-surface py-3 pl-4 text-body text-ink font-[inherit] placeholder:text-ink-muted ${props.trailing ? 'pr-14' : 'pr-12'}`}
        value={props.value}
        rows={props.minHeight ? 1 : undefined}
        maxLength={props.maxLength}
        autoFocus={props.autoFocus}
        placeholder={props.placeholder}
        aria-label={props.label ? undefined : props.ariaLabel}
        onChange={(e) => {
          renumberAfter(e.currentTarget, e.nativeEvent);
          props.onChange(e.target.value);
        }}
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
      {props.trailing && <div className="absolute bottom-2 right-2">{props.trailing}</div>}
      </div>
    </div>
  );
}
