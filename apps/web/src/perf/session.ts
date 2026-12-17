// 把記號變成量測：換頁、開 App 到動態可用，以及待在每個畫面期間最慢的互動與版面位移（14 第三節 3）。
// 不碰瀏覽器，時間與互動、位移的資料都由 collect.ts 給，才能單獨測試。
import type { PerfSample, PerfSource, TrackScreen } from '@zhusha/core';
import type { PerfMark } from './marks.ts';

// 量換頁的 7 個畫面
export const MAIN_SCREENS: ReadonlySet<TrackScreen> = new Set(['home', 'cook', 'mine', 'wishes', 'person', 'me', 'record']);
/** 每次開 App 最多量幾次換頁 */
export const MAX_NAVS = 50;
// 超過這麼久多半不是在等（例如卡在錯誤畫面），不記
const MAX_WAIT_MS = 60_000;

export interface SessionDeps {
  /** 打開時的畫面；feed 是直接打開動態的網址（不帶參數） */
  opened: { screen: TrackScreen; feed: boolean };
  newId(): string;
  emit(sample: PerfSample): void;
  /** 這段時間（不含 from、含 to）開始的互動裡最慢的一次；沒有互動或瀏覽器不支援是 null */
  slowest(from: number, to: number): number | null;
  /** 這段時間版面位移的總和；瀏覽器不支援是 null */
  shifted(from: number, to: number): number | null;
}

type Visit = { screen: TrackScreen; from: number; to: number; source: PerfSource };

export function createPerfSession(deps: SessionDeps) {
  let screen = deps.opened.screen;
  let visit: Visit | null = { screen, from: 0, to: Infinity, source: 'cold' };
  let ended: Visit[] = [];
  const history: { at: number; screen: TrackScreen }[] = [{ at: 0, screen }];
  let navs = 0;
  let pending: { metric: 'app_ready' | 'nav'; screen: TrackScreen; at: number } | null = deps.opened.feed
    ? { metric: 'app_ready', screen: 'home', at: 0 }
    : null;

  function leave(at: number) {
    if (visit) ended.push({ ...visit, to: at });
    visit = null;
  }

  function go(m: Extract<PerfMark, { type: 'go' }>) {
    // 發紀錄裡換步驟（選照片 → 寫內容）不是換畫面
    if (m.from === 'record' && m.to === 'record') return;
    leave(m.at);
    screen = m.to;
    history.push({ at: m.at, screen });
    if (m.auto && pending) {
      // 轉址：從原本按下的那一刻繼續算；開 App 的那一次轉去別的畫面就不算了
      pending = pending.metric === 'nav' || m.to === 'home' ? { ...pending, screen: m.to } : null;
    } else {
      navs += 1;
      pending = navs <= MAX_NAVS ? { metric: 'nav', screen: m.to, at: m.at } : null;
    }
    if (navs <= MAX_NAVS) visit = { screen, from: m.at, to: Infinity, source: 'nav' };
  }

  function ready(m: Extract<PerfMark, { type: 'ready' }>) {
    if (!pending || pending.screen !== m.screen || m.at < pending.at) return;
    const { metric, at } = pending;
    pending = null;
    const value = m.painted - at;
    if (value > MAX_WAIT_MS || !MAIN_SCREENS.has(m.screen)) return;
    const waitMs = Math.min(Math.max(0, m.dataAt - at), value);
    deps.emit({
      id: deps.newId(),
      metric,
      value,
      screen: m.screen,
      source: metric === 'nav' ? 'nav' : 'cold',
      waitMs,
      paintMs: value - waitMs,
      cached: waitMs === 0,
    });
  }

  return {
    handle(m: PerfMark): void {
      if (m.type === 'go') go(m);
      else if (m.type === 'ready') ready(m);
      else if (m.type === 'void') pending = null;
      else if (m.type === 'hide') {
        // 進背景：還在等的作廢，不然回來時會變成很慢的一次
        leave(m.at);
        pending = null;
      } else if (navs <= MAX_NAVS) visit = { screen, from: m.at, to: Infinity, source: 'foreground' };
    },
    /** 瀏覽器的上一頁快取還原：和回到前景分開 */
    restored(): void {
      if (visit) visit.source = 'bfcache';
    },
    /** 那個時間在哪個畫面 */
    screenAt(at: number): TrackScreen {
      return history.findLast((h) => h.at < at)?.screen ?? deps.opened.screen;
    },
    /** 送出已經離開的畫面；回傳之後還用得到的最早時間（更早的互動與位移可以丟掉） */
    drain(): number {
      for (const v of ended) {
        if (!MAIN_SCREENS.has(v.screen)) continue;
        const inp = deps.slowest(v.from, v.to);
        const cls = deps.shifted(v.from, v.to);
        const base = { screen: v.screen, source: v.source };
        if (inp !== null) deps.emit({ id: deps.newId(), metric: 'screen_inp', value: inp, ...base });
        if (cls !== null) deps.emit({ id: deps.newId(), metric: 'screen_cls', value: cls, ...base });
      }
      ended = [];
      return visit?.from ?? Infinity;
    },
  };
}
