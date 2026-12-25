import { parseBody, type BodyBlock, type BodyLine } from '@zhusha/core';
import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { t } from '../../i18n/index.ts';
import { moreLeft } from './moreLeft.ts';
import { summaryLines } from './summary.ts';

const LINK = 'text-brand no-underline';
// 網址沒有可以換行的地方，任何字元都能斷；自訂的文字照一般規則換行
const linkClass = (part: { text?: string }) => `${LINK} ${part.text === undefined ? 'break-all' : 'break-words'}`;

// 一行：文字與連結。連結只有 http／https（解析時已經過濾）；linkable 是 false 時（動態卡片）照樣顯示顏色但不能點
function Inline({ line, linkable }: { line: BodyLine; linkable: boolean }) {
  return (
    <>
      {line.map((part, i) =>
        part.type === 'text' ? (
          <span key={i}>{part.text}</span>
        ) : linkable ? (
          <a key={i} href={part.url} target="_blank" rel="noopener noreferrer" className={linkClass(part)}>
            {part.text ?? part.url}
          </a>
        ) : (
          <span key={i} className={linkClass(part)}>{part.text ?? part.url}</span>
        ),
      )}
    </>
  );
}

function Block({ block, linkable }: { block: BodyBlock; linkable: boolean }) {
  if (block.type === 'paragraph') {
    return (
      <p className="m-0 whitespace-pre-wrap break-words">
        {block.lines.map((line, i): ReactNode => (
          <span key={i}>
            {i > 0 && <br />}
            <Inline line={line} linkable={linkable} />
          </span>
        ))}
      </p>
    );
  }
  const items = block.items.map((line, i) => (
    <li key={i} className="break-words pl-2">
      <Inline line={line} linkable={linkable} />
    </li>
  ));
  return block.type === 'bullets' ? (
    <ul className="m-0 list-disc pl-5">{items}</ul>
  ) : (
    <ol className="m-0 list-decimal pl-5">{items}</ol>
  );
}

// 做法和心得的完整顯示（17 第五節〈內文格式〉）：用 React 元素畫，不轉成 HTML 字串
export function CookBody({ body, className = '' }: { body: string | null | undefined; className?: string }) {
  const blocks = useMemo(() => parseBody(body), [body]);
  if (blocks.length === 0) return null;
  return (
    <div className={className}>
      {blocks.map((block, i) => (
        <div key={i} className={i === 0 ? '' : block.type === 'paragraph' ? 'mt-2' : 'mt-1.5'}>
          <Block block={block} linkable />
        </div>
      ))}
    </div>
  );
}

// 動態卡片的摘要：畫面上最多兩行，照格式顯示，連結不能點。還有沒顯示的內容時，第二行結尾接「…更多」；
// 它不是另一顆按鈕，整塊摘要本來就在連到紀錄頁的連結裡。
export function CookBodySummary({ body, className = '' }: { body: string | null | undefined; className?: string }) {
  const { lines, more } = useMemo(() => summaryLines(parseBody(body), 2), [body]);
  const box = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const label = useRef<HTMLSpanElement>(null);
  // 「…更多」離左邊多遠；null 是內容都顯示完了，不用出現
  const [left, setLeft] = useState<number | null>(null);

  // 一行放得下多少字要看螢幕寬度，只能排好版再量；在畫出來之前量完，看不到跳動
  useLayoutEffect(() => {
    if (!box.current || !content.current || !label.current) return;
    const els = { box: box.current, content: content.current, label: label.current };
    const measure = () => setLeft(moreLeft(els, more));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(els.box);
    return () => observer.disconnect();
  }, [lines, more]);

  if (lines.length === 0) return null;
  return (
    // 3.2em 是兩行（行高 1.6）
    <div ref={box} className={`relative max-h-[3.2em] overflow-hidden ${className}`}>
      <div ref={content}>
        {lines.map((l, i) => (
          <div key={i} className="flex gap-2">
            {l.marker && <span aria-hidden="true" className="shrink-0">{l.marker}</span>}
            <span className="min-w-0 break-words">
              <Inline line={l.content} linkable={false} />
            </span>
          </div>
        ))}
      </div>
      {/* 底色和動態一樣，蓋住後面放不下的字 */}
      <span
        className={`absolute right-0 bottom-0 whitespace-nowrap bg-bg text-ink-muted ${left === null ? 'invisible' : ''}`}
        style={{ left: left ?? 0 }}
      >
        <span ref={label}>{t('feed.cook.more')}</span>
      </span>
    </div>
  );
}
