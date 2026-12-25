// 後台的圖（17〈後台的數據圖表〉）：只用品牌色一個色相，數字一律用文字寫出來，不只靠顏色或長短。
import { useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { formatNumber, t } from '../../i18n/index.ts';
import { niceMax, ratio } from './engagement.ts';

export const percent = (r: number) => formatNumber(r, { style: 'percent', maximumFractionDigits: 0 });

export function Tiles({ children }: { children: ReactNode }) {
  return <ul className="m-0 grid list-none grid-cols-2 gap-2 p-0 sm:grid-cols-4">{children}</ul>;
}

export function Tile({ label, value, note }: { label: string; value: string; note?: string | null }) {
  return (
    <li className="flex min-w-0 flex-col rounded-card border border-solid border-line p-3">
      <span className="text-small text-ink-muted">{label}</span>
      <span className="text-heading font-bold">{value}</span>
      {note && <span className="text-small text-ink-muted">{note}</span>}
    </li>
  );
}

export interface Point {
  label: string;
  value: number | null; // null 是那時候還沒開始記，留白、不畫成 0
}

// 隨時間變化：上面寫一個數字（預設最新的），滑過、點一下或用左右鍵看別的時間點
export function TrendChart({
  title,
  points,
  kind = 'columns',
  format = formatNumber,
  selected,
}: {
  title: string;
  points: readonly Point[];
  kind?: 'line' | 'columns';
  format?: (n: number) => string;
  selected?: number; // 平常寫哪一個時間點；不給就是最新的
}) {
  const [picked, setPicked] = useState<number | null>(null);
  const last = points.length - 1;
  const at = Math.min(picked ?? selected ?? last, last);
  const point = points[at];
  if (!point) return null;
  const max = niceMax(Math.max(0, ...points.map((p) => p.value ?? 0)));
  const text = point.value === null ? '—' : format(point.value);
  // 折線的點落在每一格的中間，和長條、滑過的位置對得起來
  const x = (i: number) => ((i + 0.5) / points.length) * 100;
  const y = (v: number) => 100 - (v / max) * 100;

  const pick = (e: PointerEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    setPicked(Math.max(0, Math.min(last, Math.floor(((e.clientX - box.left) / box.width) * points.length))));
  };
  const onKeyDown = (e: KeyboardEvent) => {
    const to = { ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: last }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    setPicked(Math.max(0, Math.min(last, to)));
  };

  return (
    <div className="min-w-0">
      <div className="flex flex-wrap items-baseline justify-between gap-x-2">
        <span className="text-caption">{title}</span>
        <span className="whitespace-nowrap">
          <span className="mr-1.5 text-small text-ink-muted">{point.label}</span>
          <span className="font-bold">{text}</span>
        </span>
      </div>
      <div className="mt-1 flex gap-1.5">
        <div
          role="slider"
          tabIndex={0}
          aria-label={title}
          aria-valuemin={0}
          aria-valuemax={last}
          aria-valuenow={at}
          aria-valuetext={`${point.label} ${text}`}
          onPointerMove={pick}
          onPointerDown={pick}
          onPointerLeave={(e) => e.pointerType === 'mouse' && setPicked(null)}
          onBlur={() => setPicked(null)}
          onKeyDown={onKeyDown}
          className="relative h-16 min-w-0 sm:h-24 flex-1 touch-pan-y border-0 border-y border-solid border-line"
        >
          {kind === 'columns' ? (
            <div className="flex h-full items-end">
              {points.map((p, i) => (
                <div key={p.label} className="flex h-full min-w-0 flex-1 items-end justify-center px-px">
                  <div
                    className={`w-full max-w-6 rounded-t-[4px] bg-brand ${i === at ? '' : 'opacity-55'}`}
                    // 有數字但很小的也看得到
                    style={{ height: p.value ? `max(2px, ${(p.value / max) * 100}%)` : 0 }}
                  />
                </div>
              ))}
            </div>
          ) : (
            <>
              <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden className="absolute inset-0 h-full w-full overflow-visible">
                <path
                  d={points.map((p, i) => (p.value === null ? '' : `${points[i - 1]?.value == null ? 'M' : 'L'}${x(i)} ${y(p.value)}`)).join(' ')}
                  fill="none"
                  stroke="var(--c-brand)"
                  strokeWidth={2}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                  vectorEffect="non-scaling-stroke"
                />
              </svg>
              {picked !== null && <div className="absolute inset-y-0 w-px bg-ink-muted" style={{ left: `${x(at)}%` }} />}
              {point.value !== null && (
                <div
                  className="absolute size-2.5 -translate-1/2 rounded-full bg-brand outline-2 outline-surface"
                  style={{ left: `${x(at)}%`, top: `${y(point.value)}%` }}
                />
              )}
            </>
          )}
        </div>
        <div aria-hidden className="flex flex-col justify-between text-tab leading-none text-ink-muted tabular-nums">
          <span>{format(max)}</span>
          <span>{format(0)}</span>
        </div>
      </div>
      <div aria-hidden className="mt-1 flex justify-between pr-6 text-tab text-ink-muted">
        <span>{points[0]!.label}</span>
        <span>{points[last]!.label}</span>
      </div>
    </div>
  );
}

// 分佈：每一根都寫數字
export function Distribution({ title, bars }: { title: string; bars: readonly { label: string; value: number }[] }) {
  const max = Math.max(1, ...bars.map((b) => b.value));
  return (
    <div className="min-w-0">
      <span className="text-caption">{title}</span>
      <ul aria-label={title} className="m-0 mt-1 flex list-none p-0">
        {bars.map((b) => (
          <li key={b.label} className="flex min-w-0 flex-1 flex-col items-center text-center">
            <span className="order-last mt-1 text-tab text-ink-muted">{b.label}</span>
            <div className="flex h-20 w-full flex-col sm:h-24 items-center justify-end border-0 border-b border-solid border-line">
              <span className="text-small font-bold">{formatNumber(b.value)}</span>
              <div className="w-3/5 max-w-6 rounded-t-[4px] bg-brand" style={{ height: `${(b.value / max) * 75}%` }} />
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

// 一列一條橫條：幾個人裡的幾個人，或和最多的那一項比
export function Meter({ label, value, share }: { label: string; value: string; share: number }) {
  return (
    <li className="py-1.5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <span className="text-caption">{label}</span>
        <span className="text-caption font-bold tabular-nums">{value}</span>
      </div>
      <div aria-hidden className="mt-1 h-2 overflow-hidden rounded-full bg-line">
        <div className="h-full rounded-full bg-brand" style={{ width: `${Math.min(share, 1) * 100}%` }} />
      </div>
    </li>
  );
}

export function PeopleMeter({ label, n, total }: { label: string; n: number; total: number }) {
  const r = ratio(n, total);
  return <Meter label={label} value={t('admin.engage.share', { percent: percent(r), n: formatNumber(n), total: formatNumber(total) })} share={r} />;
}

export function MeterList({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      {title && <h3 className="m-0 mb-1 text-caption font-bold">{title}</h3>}
      <ul className="m-0 list-none p-0">{children}</ul>
    </div>
  );
}

// 一個整體分成幾段。由深到淺是參與由多到少，最後一段（沒有的）用灰色；每一段的數字寫在下面
const SHADES = ['color-mix(in srgb, var(--c-brand) 60%, var(--c-ink))', 'var(--c-brand)', 'color-mix(in srgb, var(--c-brand) 55%, var(--c-surface))'];
const REST = 'color-mix(in srgb, var(--c-ink-muted) 45%, var(--c-surface))';

export function Split({ title, parts }: { title: string; parts: readonly { label: string; n: number }[] }) {
  const total = parts.reduce((sum, p) => sum + p.n, 0);
  const shade = (i: number) => (i === parts.length - 1 ? REST : SHADES[i]);
  return (
    <div className="min-w-0">
      <span className="text-caption">{title}</span>
      <div aria-hidden className="mt-2 flex h-3 gap-0.5 overflow-hidden rounded-full">
        {parts.map((p, i) => p.n > 0 && <div key={p.label} style={{ flex: `${p.n} 0 0`, background: shade(i) }} />)}
      </div>
      <ul className="m-0 mt-2 grid list-none grid-cols-1 gap-x-4 gap-y-1 p-0 sm:grid-cols-2">
        {parts.map((p, i) => (
          <li key={p.label} className="flex items-center gap-2 text-caption">
            <span aria-hidden className="size-3 shrink-0 rounded-[3px]" style={{ background: shade(i) }} />
            <span className="min-w-0 flex-1">{p.label}</span>
            <span className="font-bold tabular-nums">{t('admin.engage.part', { n: formatNumber(p.n), percent: percent(ratio(p.n, total)) })}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

// 圖上的數字全部列成表格，預設收起來
export function NumberTable({ title, head, rows }: { title: string; head: readonly string[]; rows: readonly (readonly string[])[] }) {
  return (
    <details className="rounded-card bg-surface p-4">
      <summary className="cursor-pointer text-caption font-bold">{title}</summary>
      <div className="mt-3 max-h-96 overflow-auto">
        <table className="w-full border-collapse text-caption">
          <thead>
            <tr>
              {head.map((h, i) => (
                <th key={h} scope="col" className={`sticky top-0 bg-surface p-2 font-bold whitespace-nowrap ${i === 0 ? 'pl-0 text-left' : 'text-right'}`}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map(([first, ...cells]) => (
              <tr key={first} className="border-0 border-t border-solid border-divider">
                <th scope="row" className="p-2 pl-0 text-left font-normal">{first}</th>
                {cells.map((c, i) => (
                  <td key={head[i + 1]} className="p-2 text-right whitespace-nowrap tabular-nums">{c}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}
