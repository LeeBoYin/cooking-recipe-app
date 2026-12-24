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
// 動態的每一則：往左右延伸到畫面邊緣（抵掉頁面的 16px 內距），和上一則之間一條全寬的 surface-2 細線（比 line 淡），上下各留 16px（和左右的內距一樣）
export const FEED_ITEM = '-mx-4 border-0 border-t border-solid border-surface-2 px-4 py-4 first:border-t-0 first:pt-0';

export function FeedSkeleton({ count = 2 }: { count?: number }) {
  return (
    <Busy className="flex flex-col pt-2">
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className={`flex flex-col gap-2 ${FEED_ITEM}`}>
          <span className="flex items-center gap-2">
            <Block className="size-9 rounded-full" />
            <Block className="h-4 w-24 rounded-tag" />
          </span>
          <Block className="-mx-4 aspect-square" />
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

// 名單面板（誰按了、也想做與做過）：每人一列頭像＋名字。人數在打開前就知道，有幾個人畫幾列，最多 8 列（超過的反正要捲）
export function PeopleSkeleton({ count }: { count: number }) {
  return (
    <Busy className="flex flex-col">
      {Array.from({ length: Math.min(count, 8) }, (_, i) => (
        <div key={i} className="flex min-h-12 items-center gap-3 py-1">
          <Block className="size-9 shrink-0 rounded-full" />
          <Block className="h-4 w-24 rounded-tag" />
        </div>
      ))}
    </Busy>
  );
}

// 「我和朋友」頁的朋友卡片：上面頭像一列、下面一行摘要，讀好後不跳動
export function FriendCardsSkeleton({ count = 3 }: { count?: number }) {
  return (
    <Busy className="flex flex-col gap-3">
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="flex flex-col rounded-card bg-surface px-3">
          <div className="flex items-center gap-3 py-3">
            <Block className="size-14 shrink-0 rounded-full" />
            <span className="flex flex-1 flex-col gap-2">
              <Block className="h-4 w-1/3 rounded-tag" />
              <Block className="h-3.5 w-2/3 rounded-tag" />
            </span>
          </div>
          <div className="flex items-center gap-3 border-0 border-t border-solid border-divider py-3.5">
            <Block className="mx-2 size-10 shrink-0 rounded-thumb" />
            <span className="flex flex-1 flex-col gap-2">
              <Block className="h-3.5 w-1/3 rounded-tag" />
              <Block className="h-4 w-1/2 rounded-tag" />
            </span>
          </div>
        </div>
      ))}
    </Busy>
  );
}

// 一列一筆的列表（想做、草稿、垃圾桶）；thumb 有值時左邊多一塊縮圖，short 是較矮的一列
export function RowsSkeleton({ count = 4, thumb = false, short = false }: { count?: number; thumb?: boolean; short?: boolean }) {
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
          <Block key={i} className={`${short ? 'h-16' : 'h-24'} rounded-card`} />
        ),
      )}
    </Busy>
  );
}

// 好友代號那一行：和有複製鈕的實際那一行一樣高（36px）
export function FriendCodeLineSkeleton() {
  return (
    <div className="flex h-9 items-center">
      <Block className="h-4 w-1/2 rounded-tag" />
    </div>
  );
}

// 「我和朋友」頁：頂端列（72px 頭像、暱稱、自我介紹）、好友代號一行、好友區塊的標題與列表。
// 外框尺寸和 MePage 的頂端列一致，資料回來時版面不跳動
export function MeSkeleton() {
  return (
    <Busy className="flex flex-col gap-3.5">
      <div className="flex h-[calc(16px+env(safe-area-inset-top)+72px+4px)] items-center gap-3.5 px-4 pt-[calc(16px+env(safe-area-inset-top))] pb-1">
        <Block className="size-[72px] shrink-0 rounded-full" />
        <span className="flex min-w-0 flex-1 flex-col gap-2">
          <Block className="h-5 w-2/5 rounded-tag" />
          <Block className="h-4 w-3/5 rounded-tag" />
        </span>
      </div>
      <FriendCodeLineSkeleton />
      <div className="mt-1 flex items-center justify-between gap-3">
        <Block className="h-6 w-16 rounded-tag" />
        <Block className="h-9 w-24 rounded-card" />
      </div>
      <FriendCardsSkeleton />
    </Busy>
  );
}

// 編輯個人資料：置中的頭像、暱稱與自我介紹兩個欄位、儲存鈕
export function ProfileEditSkeleton() {
  return (
    <Busy className="flex flex-col gap-3.5">
      <Block className="mx-auto size-[72px] rounded-full" />
      <Block className="h-14 rounded-card" />
      <Block className="h-24 rounded-card" />
      <Block className="h-12 rounded-card" />
    </Busy>
  );
}

// 邀請朋友：剩餘名額一行、兩個邀請名額、建立邀請的按鈕
export function InviteSkeleton() {
  return (
    <Busy className="flex flex-col gap-3">
      <Block className="h-4 w-1/2 rounded-tag" />
      <Block className="h-14 rounded-card" />
      <Block className="h-14 rounded-card" />
      <Block className="h-12 rounded-card" />
    </Busy>
  );
}

// 一筆紀錄頁：滿版的方形照片、菜名、兩行文字。頂端的返回列由呼叫的地方自己放
export function CookSkeleton({ photo = true }: { photo?: boolean }) {
  return (
    <Busy className="flex flex-col gap-3">
      {photo && <Block className="-mx-4 aspect-square" />}
      <Block className="h-6 w-2/5 rounded-tag" />
      <Block className="h-4 w-full rounded-tag" />
      <Block className="h-4 w-3/5 rounded-tag" />
    </Busy>
  );
}

// 「做成圖卡」：頁面的程式第一次打開才下載，下載期間先畫同形的骨架（頂端列、預覽框、分段切換）。
// bar 是頂端列（有返回鈕，下載期間也能退回去）；ratio 是預覽框的長寬比；tabs 是預覽下面有幾列分段切換
export function CardPageSkeleton({ bar, ratio, tabs }: { bar: ReactNode; ratio: number; tabs: number }) {
  return (
    <section className="pb-28">
      {bar}
      <Busy>
        <div className="-mx-4 flex justify-center bg-surface-2 px-8 py-5">
          <span aria-hidden className="skeleton block max-w-full" style={{ width: `min(100%, calc(52dvh * ${ratio}))`, aspectRatio: `${ratio}` }} />
        </div>
        <div className="mt-4 flex flex-col gap-3">
          {Array.from({ length: tabs }, (_, i) => (
            <Block key={i} className="h-12 rounded-full" />
          ))}
        </div>
      </Busy>
    </section>
  );
}

// 「拼一張」：整頁的畫布，頂端列與成品的框（位置和 features/card/CollageCanvas.tsx 一樣）
export function CollageSkeleton({ bar, ratio }: { bar: ReactNode; ratio: number }) {
  return (
    <section className="fixed inset-0 overflow-hidden bg-surface-2">
      {bar}
      <Busy>
        <div className="absolute inset-x-4 top-[calc(env(safe-area-inset-top)+64px)] bottom-[calc(env(safe-area-inset-bottom)+72px)] grid place-items-center [container-type:size]">
          <span aria-hidden className="skeleton block" style={{ width: `min(100cqw, ${ratio * 100}cqh)`, aspectRatio: `${ratio}` }} />
        </div>
      </Busy>
    </section>
  );
}

// 打開 App 時的畫面：和動態同樣的外框（字標、卡片），確認登入與帳號期間先顯示它
export function AppLoadingScreen() {
  return (
    <div className="mx-auto min-h-dvh max-w-[560px] px-4 pt-[calc(16px+env(safe-area-inset-top))]">
      {/* 和動態的頂端列一樣：上內距 10px（外框留 16px，往上拉 6px），字標在 64px 高的列裡上下置中 */}
      <div className="-mt-1.5 flex h-11 items-center">
        <Wordmark label={t('wordmark.label')} />
      </div>
      <FeedSkeleton />
    </div>
  );
}
