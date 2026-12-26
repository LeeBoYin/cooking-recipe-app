// 哪些表現不錯、哪些要留意（14 第四節〈怎麼判斷好壞〉）：門檻改這裡時，14 的表一起改。
// 人少時一兩個人就會讓比例大變，所以：
// - 比例：多 2 個人、少 2 個人結論都一樣，才標「不錯」或「留意」；分母不到 10 就不判斷。
// - 次數：和前一段比，差 25% 以上、而且至少差 3，才算變多或變少。
import type { AdminEngagement } from '../../data/admin.ts';

export type SignalStatus = 'good' | 'ok' | 'watch' | 'few';
export type SignalSection = 'active' | 'join' | 'community' | 'interaction' | 'retention';
export type SignalId =
  | 'kept4' | 'kept1' | 'lonely' | 'answered' | 'wau' | 'opened' | 'cooks' | 'responses' | 'sharers' | 'push' | 'installed' | 'growth' | 'invites';

export interface Signal {
  id: SignalId;
  section: SignalSection;
  status: SignalStatus;
  n: number; // 比例的分子，或現在的數字
  of: number; // 比例的分母，或前一段的數字
}

export const MIN_TOTAL = 10;
export const MARGIN = 2;
const MIN_CHANGE = 3;
const CHANGE = 0.25;

// 越高越好：good 以上是不錯，不到 watch 是留意
export function rate(n: number, total: number, watch: number, good: number): SignalStatus {
  if (total < MIN_TOTAL) return 'few';
  if ((n - MARGIN) / total >= good) return 'good';
  return (n + MARGIN) / total < watch ? 'watch' : 'ok';
}

// 越低越好：good 以下是不錯，watch 以上是留意
export function rateLow(n: number, total: number, good: number, watch: number): SignalStatus {
  if (total < MIN_TOTAL) return 'few';
  if ((n - MARGIN) / total >= watch) return 'watch';
  return (n + MARGIN) / total < good ? 'good' : 'ok';
}

export function trend(now: number, before: number): SignalStatus {
  if (now + before < MIN_TOTAL) return 'few';
  const diff = now - before;
  if (Math.abs(diff) < MIN_CHANGE || Math.abs(diff) < before * CHANGE) return 'ok';
  return diff > 0 ? 'good' : 'watch';
}

// 照重要的順序：會不會回來、有沒有朋友、有沒有人回應，再來才是各功能的比例
export function signals(e: AdminEngagement): Signal[] {
  const out: Signal[] = [];
  const add = (id: SignalId, section: SignalSection, status: SignalStatus, n: number, of: number) => out.push({ id, section, status, n, of });
  const share = (id: SignalId, section: SignalSection, n: number, of: number, watch: number, good: number) => add(id, section, rate(n, of, watch, good), n, of);

  const kept = (week: number) => e.retention.find((r) => r.week === week);
  const kept4 = kept(4);
  const kept1 = kept(1);
  // 滿 4 週的人還不夠時，先看滿 1 週的
  if (!kept4 || (kept4.eligible < MIN_TOTAL && kept1 && kept1.eligible >= MIN_TOTAL)) share('kept1', 'retention', kept1?.returned ?? 0, kept1?.eligible ?? 0, 0.4, 0.55);
  else share('kept4', 'retention', kept4.returned, kept4.eligible, 0.2, 0.3);

  const lonely = (e.friends.buckets[0] ?? 0) + (e.friends.buckets[1] ?? 0);
  add('lonely', 'community', rateLow(lonely, e.users, 0.15, 1 / 3), lonely, e.users);
  share('answered', 'interaction', e.shared_cooks.answered, e.shared_cooks.count, 0.5, 0.7);

  // 今天還沒過完：比昨天為止和再往前 14 天
  const wau = e.daily.at(-2)?.wau ?? null;
  const wauBefore = e.daily.at(-16)?.wau ?? null;
  add('wau', 'active', wau === null || wauBefore === null ? 'few' : trend(wau, wauBefore), wau ?? 0, wauBefore ?? 0);
  share('opened', 'active', e.active.month, e.users, 0.5, 0.7);

  // 最近 14 天和前 14 天比；前面那 14 天還沒開始用 App 就不比
  const last = e.weekly.slice(-4);
  const comparable = last.length === 4 && e.first_open_on !== null && last[0]!.starts_on >= e.first_open_on;
  const compare = (id: SignalId, count: (w: AdminEngagement['weekly'][number]) => number) => {
    const [a = 0, b = 0, c = 0, d = 0] = last.map(count);
    add(id, 'interaction', comparable ? trend(c + d, a + b) : 'few', c + d, a + b);
  };
  compare('cooks', (w) => w.cooks);
  compare('responses', (w) => w.reactions + w.comments);

  share('sharers', 'join', e.active.sharers, e.active.month, 0.2, 0.4);
  share('push', 'join', e.active.push, e.active.month, 0.4, 0.6);
  share('installed', 'join', e.active.installed, e.active.month, 0.4, 0.6);

  // 28 天前的人數當分母，這段時間新來的人當分子
  const base = e.weekly.at(-5)?.users ?? 0;
  share('growth', 'community', e.users - base, base, 0.1, 0.2);
  share('invites', 'community', e.invites.accepted, e.invites.created, 0.25, 0.5);
  return out;
}

export const withStatus = (list: readonly Signal[], status: SignalStatus) => list.filter((s) => s.status === status);
