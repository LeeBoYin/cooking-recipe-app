// 回報問題／給建議（02 N）。截圖先傳到私有 bucket `feedback` 自己的前綴（只能傳、不能讀也不能覆寫），
// 送出經 submit_feedback；次數上限與檔案是否傳完由資料庫檢查。
import { platformFromUserAgent } from './errors.ts';
import { supabase } from './supabase.ts';
import { isStandalone } from '../pwa/install.ts';

export type FeedbackKind = 'bug' | 'idea';
export const FEEDBACK_MESSAGE_MAX = 1000;
export const FEEDBACK_SHOTS_MAX = 3;

export function feedbackShotPath(userId: string, feedbackId: string, slot: number): string {
  return `users/${userId}/${feedbackId}/${slot}.webp`;
}

export async function uploadFeedbackShot(path: string, blob: Blob): Promise<void> {
  const { error } = await supabase().storage.from('feedback').upload(path, blob, { contentType: 'image/webp', upsert: false });
  // 傳到了但沒收到回應，再傳一次會說已經有了：就是傳好了
  if (error && !/already exists|duplicate/i.test(error.message)) throw error;
}

export class FeedbackRateLimited extends Error {}

export async function submitFeedback(input: { id: string; kind: FeedbackKind; message: string; screenshots: number }): Promise<void> {
  const { error } = await supabase().rpc('submit_feedback', {
    p_id: input.id,
    p_kind: input.kind,
    p_message: input.message,
    p_screenshot_count: input.screenshots,
    p_app_version: __BUILD_ID__ ? `${__APP_VERSION__}+${__BUILD_ID__}` : __APP_VERSION__,
    p_platform: platformFromUserAgent(navigator.userAgent),
    p_installed: isStandalone(),
  });
  if (!error) return;
  if (error.message.includes('rate_limited')) throw new FeedbackRateLimited();
  throw error;
}

export interface MyFeedback {
  kind: FeedbackKind;
  message: string;
  createdAt: string;
  reply: string | null;
}

// 不是自己的、不存在、網址裡的 ID 格式不對都回 null
export async function getMyFeedback(id: string): Promise<MyFeedback | null> {
  const { data, error } = await supabase().rpc('my_feedback', { p_id: id });
  if (error) {
    if (error.code === 'P0002' || error.code === '22P02') return null;
    throw error;
  }
  const row = data?.[0];
  return row ? { kind: row.kind as FeedbackKind, message: row.message, createdAt: row.created_at, reply: row.reply } : null;
}
