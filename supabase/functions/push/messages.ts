// 推播的文字與點了之後去哪裡。文字和 App 內通知中心一樣（apps/web 的 zh-TW.ts「notifications.*」與 NotificationsPage.tsx），
// 改的時候兩邊一起改；點了去哪裡和通知中心共用 packages/core 的 notificationPath。
// 只放類型文案、看得到身分的人的暱稱與菜名，不放任何留言或內文。
// 名字、菜名和中文之間的空格和 App 內一樣，用 packages/core 的 spaced。
import { notificationPath, reactionEmojis, seasonalPath, spaced } from '../../../packages/core/src/index.ts';

export interface PreparedPush {
  type: string;
  actor_names: string[];
  actor_count: number;
  post_id: string | null;
  post_kind: string | null;
  post_title: string | null;
  // 接著做、也做了：朋友新做的那一筆紀錄（舊的通知沒有）
  target_cook_id?: string | null;
  // 煮啥回覆了你的回報；舊版資料庫沒有這個欄位
  feedback_id?: string | null;
  // 反應通知：通知裡那幾位現在按了哪些種（代碼）；其他類型是 null，舊版資料庫沒有這個欄位
  reaction_kinds?: string[] | null;
  // 煮啥有狀況（只給系統管理員）：哪幾件；其他類型是 null，舊版資料庫沒有這個欄位
  alert_codes?: string[] | null;
  // 時節卡的草稿好了（只給系統管理員）：哪個月、是不是程式版本；其他類型是 null
  seasonal?: { year: number; month: number; source: string } | null;
  subscriptions: PushSubscriptionRow[];
}

export interface PushSubscriptionRow {
  id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
}

// 每月 1 號的時節卡：不是通知，送給每一個沒關掉的人
export interface PreparedSeasonalPush {
  year: number;
  month: number;
  title: string;
  subscriptions: PushSubscriptionRow[];
}

export interface PushMessage {
  title: string;
  body: string;
  url: string; // App 內的路徑
  tag: string; // 同一個 tag 的通知會取代，不堆疊
}

// 煮啥有狀況的各項文字。和 App 內後台總覽一樣（apps/web 的 zh-TW.ts「admin.health.*」），改的時候兩邊一起改
const ALERT_LABELS: Record<string, string> = {
  errors_spike: '嚴重錯誤變多',
  new_critical: '出現新的嚴重錯誤',
  cron_failed: '排程失敗',
  maintenance_missing: '每天的維護沒跑',
  weekly_missing: '每週的喚醒沒跑',
  backup_stale: '備份超過 2 天沒成功',
  data_mismatch: '資料對不上',
  calendar_missing: '還沒有明年的辦公日曆',
};

function alertTitle(codes: string[]): string {
  const labels = codes.map((c) => ALERT_LABELS[c] ?? c);
  return labels.length > 0 ? `煮啥有狀況：${labels.join('、')}` : '煮啥有狀況要你看一下';
}

function who(p: PreparedPush): string {
  if (p.actor_names.length === 0) return '一位朋友';
  const names = p.actor_names.join('、');
  return p.actor_count > p.actor_names.length ? spaced`${names}等人` : names;
}

// 時節卡的草稿：month 沒有時（不該發生）只說草稿好了
function draftTitle(s: PreparedPush['seasonal']): string {
  if (!s) return '時節卡的草稿好了';
  return `${s.month} 月的時節卡草稿好了${s.source === 'template' ? '（程式寫的簡單版本）' : ''}`;
}

export function buildSeasonalMessage(p: PreparedSeasonalPush, cardId: string): PushMessage {
  return { title: p.title, body: '', url: seasonalPath(p.year, p.month), tag: cardId };
}

// 回 null：不是要推播的類型
export function buildMessage(p: PreparedPush, notificationId: string): PushMessage | null {
  const w = who(p);
  // 歡迎卡片沒有菜名
  const dish = p.post_title ?? (p.post_kind === 'member_joined' ? '歡迎卡片' : '這道菜');
  let title: string;
  switch (p.type) {
    case 'wish_your_cook': title = p.post_kind === 'wish' ? spaced`${w}也想做${dish}` : spaced`${w}想做你的${dish}`; break;
    case 'continued_your_cook': title = spaced`${w}做了你的${dish}`; break;
    case 'adopted_your_cook': title = spaced`${w}也做了你的${dish}`; break;
    case 'comment': title = spaced`${w}在你的${dish}留言`; break;
    case 'comment_reply': title = spaced`${w}回覆了你在${dish}的留言`; break;
    case 'thread_reply': title = spaced`${w}也在${dish}的留言裡回覆了`; break;
    case 'reaction': {
      const emojis = reactionEmojis(p.reaction_kinds ?? []);
      title = emojis ? spaced`${w}對你的${dish}按了 ${emojis}` : spaced`${w}對你的${dish}按了反應`;
      break;
    }
    case 'invitee_joined': title = spaced`${w}加入了，你們已經是好友`; break;
    case 'friend_request': title = spaced`${w}想加你好友`; break;
    case 'look_invite': title = spaced`${w}做了${dish}，請你來看看`; break;
    case 'first_share': title = spaced`${w}第一次分享料理：${dish}`; break;
    case 'feedback_reply': title = '煮啥回覆了你的回報'; break;
    case 'join_request': title = '有人想加入煮啥'; break;
    case 'system_alert': title = alertTitle(p.alert_codes ?? []); break;
    case 'seasonal_draft': title = draftTitle(p.seasonal); break;
    default: return null;
  }
  const url = notificationPath({
    type: p.type,
    postId: p.post_id,
    postKind: p.post_kind,
    targetCookId: p.target_cook_id ?? null,
    feedbackId: p.feedback_id ?? null,
  });
  // 整句放標題、內文留空：iPhone 會自己加一行「from 煮啥」，標題再寫「煮啥」就重複了
  return { title, body: '', url, tag: notificationId };
}
