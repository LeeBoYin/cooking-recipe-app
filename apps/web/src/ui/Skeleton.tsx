import type { ReactNode } from 'react';
import { t } from '../i18n/index.ts';
import { Wordmark } from './Wordmark.tsx';

// 讀取中的骨架（17 第七節）：版面和真的卡片、列表一樣，用 surface 色塊代替頭像、照片、文字，
// 一道淡光由左往右掃；不顯示「載入中」的文字。色塊本身對讀屏沒有意義，整塊標 aria-busy。
export function Block({ className = '' }: { className?: string }) {
  return <span aria-hidden className={`skeleton block ${className}`} />;
}

function Busy({ className = '', children }: { className?: string; children: ReactNode }) {
  return <div aria-busy="true" className={className}>{children}</div>;
}

// 動態的卡片：頭像＋名字＋日期、方形照片、菜名、兩行摘要
export function FeedSkeleton({ count = 2 }: { count?: number }) {
  return (
    <Busy className="flex flex-col gap-6 pt-2">
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="flex flex-col gap-2">
          <span className="flex items-center gap-2">
            <Block className="size-[30px] rounded-full" />
            <Block className="h-4 w-24 rounded-tag" />
          </span>
          <Block className="aspect-square w-full rounded-card" />
          <Block className="h-5 w-2/5 rounded-tag" />
          <Block className="h-4 w-full rounded-tag" />
          <Block className="h-4 w-3/5 rounded-tag" />
        </div>
      ))}
    </Busy>
  );
}

// 「每一次」照片牆：三欄方格
export function WallSkeleton({ count = 12 }: { count?: number }) {
  return (
    <Busy className="grid grid-cols-3 gap-1">
      {Array.from({ length: count }, (_, i) => (
        <Block key={i} className="aspect-square rounded-tag" />
      ))}
    </Busy>
  );
}

// 「每道菜」：兩欄方格加兩行字
export function DishGridSkeleton({ count = 6 }: { count?: number }) {
  return (
    <Busy className="grid grid-cols-2 gap-3">
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="flex flex-col gap-1.5">
          <Block className="aspect-square rounded-card" />
          <Block className="h-4 w-3/5 rounded-tag" />
          <Block className="h-3.5 w-2/5 rounded-tag" />
        </div>
      ))}
    </Busy>
  );
}

// 一列一筆的列表（想做、草稿）；thumb 有值時左邊多一塊縮圖
export function RowsSkeleton({ count = 4, thumb = false }: { count?: number; thumb?: boolean }) {
  return (
    <Busy className="flex flex-col gap-3">
      {Array.from({ length: count }, (_, i) =>
        thumb ? (
          <div key={i} className="flex items-center gap-3">
            <Block className="size-14 shrink-0 rounded-thumb" />
            <span className="flex flex-1 flex-col gap-2">
              <Block className="h-4 w-1/2 rounded-tag" />
              <Block className="h-3.5 w-1/3 rounded-tag" />
            </span>
          </div>
        ) : (
          <Block key={i} className="h-24 rounded-card" />
        ),
      )}
    </Busy>
  );
}

// 打開 App 時的畫面：和動態同樣的外框（字標、卡片），確認登入與帳號期間先顯示它
export function AppLoadingScreen() {
  return (
    <div className="mx-auto min-h-dvh max-w-[560px] px-4 pt-[calc(16px+env(safe-area-inset-top))]">
      <div className="flex h-11 items-center">
        <Wordmark label={t('wordmark.label')} />
      </div>
      <FeedSkeleton />
    </div>
  );
}
