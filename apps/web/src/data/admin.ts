// 管理後台的資料存取（呼叫 `admin` Edge Function，見 16 第六節）與兩步驟驗證（Supabase Auth 的 TOTP）。
// 後台只拿得到帳號資料與統計；回應與畫面都不把 token 寫進紀錄或網址。
import type { PerfMetric, TrackPlatform } from '@zhusha/core';
import type { SeasonalLink } from './seasonal.ts';
import { supabase } from './supabase.ts';

export type AdminError =
  | 'unauthorized'
  | 'forbidden'
  | 'mfa_required'
  | 'invite_not_usable'
  | 'invite_pending_exists'
  | 'already_registered'
  | 'invite_capacity'
  | 'invalid_invite_input'
  | 'invalid_input'
  | 'invalid_request'
  | 'cannot_target_self'
  | 'cannot_target_admin'
  | 'user_not_found'
  | 'alert_not_found'
  | 'dish_name_not_found'
  | 'feedback_not_found'
  | 'feedback_handled'
  | 'seasonal_card_not_found'
  | 'seasonal_link_not_found'
  | 'network'
  | 'server_error';

const KNOWN: ReadonlySet<string> = new Set<AdminError>([
  'unauthorized',
  'forbidden',
  'mfa_required',
  'invite_not_usable',
  'invite_pending_exists',
  'already_registered',
  'invite_capacity',
  'invalid_invite_input',
  'invalid_input',
  'invalid_request',
  'cannot_target_self',
  'cannot_target_admin',
  'user_not_found',
  'alert_not_found',
  'dish_name_not_found',
  'feedback_not_found',
  'feedback_handled',
  'seasonal_card_not_found',
  'seasonal_link_not_found',
  'server_error',
]);

export function toAdminError(body: unknown): AdminError {
  const code = typeof body === 'object' && body !== null ? (body as { error?: unknown }).error : undefined;
  return typeof code === 'string' && KNOWN.has(code) ? (code as AdminError) : 'server_error';
}

export class AdminCallError extends Error {
  constructor(readonly code: AdminError) {
    super(code);
  }
}

// 失敗時丟 AdminCallError，讓 TanStack Query 的 mutation／query 直接用
export async function adminCall<T>(body: Record<string, unknown>): Promise<T> {
  try {
    const { data, error } = await supabase().functions.invoke('admin', { body });
    if (error) {
      const context = (error as { context?: unknown }).context;
      if (context instanceof Response) throw new AdminCallError(toAdminError(await context.json().catch(() => null)));
      throw new AdminCallError('network');
    }
    return (data as { data: T }).data;
  } catch (e) {
    throw e instanceof AdminCallError ? e : new AdminCallError('network');
  }
}

export function adminErrorOf(e: unknown): AdminError {
  return e instanceof AdminCallError ? e.code : 'server_error';
}

export interface AdminConfig {
  max_users: number;
  invite_quota: number;
  soft_delete_retention_days: number;
  ai_enabled: boolean;
  ai_monthly_budget_usd: number;
  registered_count: number;
  pending_invite_count: number;
}

export type Plan = 'free' | 'plus';

export interface AdminUser {
  user_id: string;
  email: string;
  display_name: string | null;
  role: 'user' | 'system_admin';
  status: 'active' | 'suspended';
  plan: Plan;
  created_at: string;
  last_active_at: string | null;
  accepted_via: 'password' | 'google' | null;
  invite_remaining: number; // 還剩幾個邀請名額
  ai_paused: boolean;
  // 管理員個別調整的合理使用上限；沒有覆寫是 null，只覆寫一邊時另一邊沒有欄位
  fair_use_override: { daily_usd?: number; monthly_usd?: number } | null;
}

export interface AdminOverview {
  registered_users: number;
  pending_invites: number;
  new_feedback: number;
  ai_spent_usd: number;
  ai_budget_usd: number;
  storage_bytes: number;
  database_bytes: number;
  // 現在的狀況（和每天早上的檢查同一個判斷，有就會推播給管理員）
  health_problems: string[];
  // 以下的欄位，資料庫比前端晚部署的那幾分鐘會沒有
  seasonal_draft?: { year: number; month: number; publish_on: string } | null; // 還沒發佈、沒改過的草稿
  unmatched_new?: number; // 待審的菜名有幾個
  open_ai_alerts?: number;
  max_users?: number;
  storage_limit_bytes?: number;
  database_limit_bytes?: number;
}

// 錯誤紀錄（02 N）：同一種合成一列，只有代號與次數，沒有分析 ID
export interface AdminErrorRow {
  source: string;
  kind: string;
  location: string;
  severity: 'warning' | 'critical';
  app_version: string | null;
  platform: string | null;
  count: number;
  first_at: string;
  last_at: string;
}

export interface AdminErrors {
  runs: { id: 'maintenance' | 'weekly' | 'backup'; last_ok_at: string | null; stale: boolean }[]; // 從沒回報過是 null
  errors: AdminErrorRow[];
}

export interface AdminSeasonalCard {
  id: string;
  year: number;
  month: number;
  status: 'draft' | 'published';
  source: 'ai' | 'template'; // AI 寫的，或程式照固定句型排的
  title: string;
  body: string;
  edited_at: string | null;
  published_at: string | null;
  // 內頁預覽用：和 seasonal_card_page 回的一樣
  holidays: { id: string; date: string }[];
  long_weekends: { start: string; end: string; notes: string[] }[];
  links?: AdminSeasonalLink[]; // 拿掉的也在；資料庫還沒更新時沒有這一欄
}

export interface AdminSeasonalLink extends SeasonalLink {
  id: string;
  hidden: boolean;
}

export type FeedbackStatus = 'new' | 'done';

export interface AdminFeedback {
  id: string;
  kind: 'bug' | 'idea';
  message: string;
  screenshot_count: number;
  screenshots_deleted_at: string | null;
  app_version: string;
  platform: 'ios' | 'android' | 'desktop';
  installed: boolean;
  status: FeedbackStatus;
  reply: string | null;
  handled_at: string | null;
  created_at: string;
  display_name: string | null;
  // 短效的簽名網址，只有 /object/sign/… 那一段
  avatar_url: string | null;
  screenshot_urls: string[];
}

export type DishReviewStatus = 'new' | 'seen' | 'skip';

// 每月檢討的建議（AI 給、程式檢查過）。issue 是沒通過檢查的原因
export interface DishSuggestion {
  kind: 'alias' | 'new_dish' | 'too_broad' | 'not_dish';
  dish_id: string | null;
  dish_name: string | null;
  new_name: string | null;
  reason: string;
  issue: 'invalid' | 'taken' | 'conflict' | 'broad' | null;
  issue_dish_name: string | null;
}

export interface UnmatchedDish {
  name_key: string;
  name: string;
  review_status: DishReviewStatus;
  suggestion: DishSuggestion | null; // 還沒檢討的是 null
}

export interface AiMatchedDish {
  name: string;
  dish_id: string;
  dish_name: string;
}

// 菜名的結尾對到 dish_name，AI 認為是別的（ai_names 是 AI 給的通用菜名，可能不只一種說法）
export interface DisputedDish extends AiMatchedDish {
  ai_names: string[];
}

// 字典裡的一道菜；terms 是正規化後的名稱與別名
export interface DishOption {
  id: string;
  name: string;
  terms: string[];
}

// 修正一道菜時從這裡選。一次最多回 1,000 列，字典比這多時分幾次讀
export async function listDishOptions(): Promise<DishOption[]> {
  const PAGE = 1000;
  const all: DishOption[] = [];
  for (;;) {
    const { data, error } = await supabase()
      .from('dishes')
      .select('id, name, match_terms')
      .eq('deprecated', false)
      .order('id')
      .range(all.length, all.length + PAGE - 1);
    if (error) throw error;
    all.push(...data.map((d) => ({ id: d.id, name: d.name, terms: d.match_terms })));
    if (data.length < PAGE) return all;
  }
}

// 每月匯總的一列；segment 空字串＝全站
export interface MetricRow {
  month: string;
  metric: string;
  segment: string;
  value: number;
  sample_size: number;
}

// 18 第三節的門檻目前的次數（全站，現算）
export interface AdminGates {
  active_users: number; // 最近 28 天發過紀錄的人
  weekly_cooks: ReadonlyArray<{ starts_on: string; cooks: number }>; // 由舊到新的四段，每段 7 天
  total_cooks: number;
  dishes_by_2: number;
  dishes_by_3: number;
  continue_cooks: number;
  second_gen_chains: number;
}

// 社群與參與（14 第四節，現算）：只有人數與次數。日、週都是台灣日曆，由舊到新
export interface AdminEngagement {
  today: string;
  first_open_on: string | null; // 從哪一天開始有「打開 App」的紀錄；更早的不知道
  users: number;
  daily: ReadonlyArray<{ day: string; dau: number; wau: number | null; mau: number | null }>;
  // 最近 28 天打開過的人；month 是全部，其他是其中幾個人
  active: {
    today: number;
    week: number;
    month: number;
    installed: number;
    push: number;
    has_friend: number;
    invited: number;
    cooked: number;
    continued: number;
    wished: number;
    responded: number;
    sharers: number;
    responders: number;
    days: readonly number[]; // 28 天內打開 1、2–3、4–7、8–14、15 天以上的人
    open_days: number;
  };
  friends: { average: number; median: number; buckets: readonly number[] }; // 0、1、2、3–5、6–10、11–20、21 位以上
  friendships: number;
  invites: { created: number; accepted: number };
  shared_cooks: { count: number; answered: number; responses: number };
  weekly: ReadonlyArray<{
    starts_on: string;
    cooks: number;
    wishes: number;
    reactions: number;
    comments: number;
    friendships: number;
    users: number;
  }>;
  retention: ReadonlyArray<{ week: number; eligible: number; returned: number }>; // 不到 5 人的那一週不回
}

// 效能（14 第三節 3）：只有匯總；每個指標的 p75、筆數與評等
export type PerfRating = 'good' | 'fair' | 'poor';
export interface PerfCell {
  p75: number;
  count: number;
  rating: PerfRating;
  // 只有換頁與開 App：等資料、畫畫面的 p75，資料已在手機的筆數
  wait_p75?: number;
  paint_p75?: number;
  cached_count?: number;
}
export type PerfCells = Partial<Record<PerfMetric, PerfCell>>;
export interface AdminPerf {
  summary: PerfCells;
  versions: { build_id: string; first_at: string; count: number; metrics: PerfCells }[]; // 新的在前
  screens: { screen: string; count: number; metrics: PerfCells }[];
}
export interface PerfFilter {
  days: 7 | 30;
  platform: TrackPlatform | null;
  installed: boolean | null;
}

export type InviteState = 'pending' | 'accepted' | 'expired' | 'revoked';

export interface AdminInvite {
  id: string;
  note: string | null;
  plan: 'free' | 'plus';
  state: InviteState;
  befriend_inviter: boolean;
  counts_toward_quota: boolean; // 使用者發的占名額；後台發的不占
  inviter_name: string | null;
  expires_at: string;
  created_at: string;
  accepted_at: string | null;
}

// 設定檔唯讀：每個 AI 任務用的模型（後端 _shared/ai-models.ts）
export interface AiModelRow {
  task: string;
  model: string;
  effort: string;
  thinking: 'adaptive' | 'off';
  max_output_tokens: number;
}

export interface AuditLog {
  id: string;
  admin_user_id: string;
  admin_name: string | null;
  action: string;
  target_type: string | null;
  target_id: string | null;
  detail: Record<string, unknown>;
  created_at: string;
}

// ── AI 用量與保護（M1a-04 的後端、M1a-13 的畫面）──

export type BudgetState = 'ok' | 'degraded' | 'exhausted';

export interface AiUsageTaskRow {
  task: string;
  model: string;
  calls: number;
  failures: number;
  cost_usd: number;
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens: number;
  cache_write_tokens: number;
  // 輸出檢查的結果（只有首頁點子、對話、展開做法會記；其他任務三個都是 0）
  passed: number;
  rewritten: number;
  blocked: number;
}

export interface AiUsageUser {
  user_id: string;
  display_name: string | null;
  cost_usd: number;
  calls: number;
}

export interface AiUsage {
  month: string; // 'YYYY-MM'（UTC）
  spent_usd: number;
  budget_usd: number;
  ratio: number;
  state: BudgetState;
  call_count: number;
  console: { hard_cap_usd: number; budget_usd: number; margin_usd: number; spent_vs_cap_ratio: number | null };
  open_alert_count: number;
  paused_user_count: number;
  by_task: AiUsageTaskRow[];
  top_users: AiUsageUser[];
}

export type AiAlertKind =
  | 'rate_limited'
  | 'fair_use_daily'
  | 'fair_use_monthly'
  | 'repeated_input'
  | 'oversized_input'
  | 'multi_device_burst'
  | 'budget_80'
  | 'budget_100';

export type AiAlertResolution = 'ok' | 'override_raised' | 'ai_paused';
export type AiAlertStatus = 'open' | 'resolved';

export interface AiAlert {
  id: string;
  user_id: string | null; // 空的是全站的提醒（預算 80%／100%）
  display_name: string | null;
  ai_paused: boolean | null;
  kind: AiAlertKind;
  detail: Record<string, unknown>;
  created_at: string;
  resolved_at: string | null;
  resolved_by_name: string | null;
  resolution: AiAlertResolution | null;
}

export interface FairUseLimit {
  dailyUsd: number;
  monthlyUsd: number;
}

export interface AiProtection {
  schemaVersion: 1;
  perMinute: number;
  perHour: number;
  fairUse: { free: FairUseLimit; plus: FairUseLimit };
  anomaly: {
    rateBlockAlerts: number;
    repeatedInputCount: number;
    oversizedStreak: number;
    oversizedRatio: number;
    burstCalls: number;
    burstDevices: number;
    burstWindowMinutes: number;
  };
  consoleHardCapUsd: number;
}

export interface AiProtectionInfo {
  protection: AiProtection;
  ai_monthly_budget_usd: number;
  ai_budget_alert_ratio: number;
  console: { hard_cap_usd: number; budget_usd: number; margin_usd: number; budget_within_cap: boolean };
}

// 後台只改得到 Console 硬上限；其他用量保護的數值（03〈用量保護〉）不顯示，原樣送回。
// 範圍和資料庫的 ai_protection_valid 一致。
export function isConsoleHardCap(v: number): boolean {
  return Number.isFinite(v) && v >= 0 && v <= 100000;
}

export function withConsoleHardCap(protection: AiProtection, consoleHardCapUsd: number): AiProtection {
  return { ...protection, consoleHardCapUsd };
}

// 用量頁可選的月份：本月加前 12 個月，新的在前（UTC，和後端算月份的方式一樣）
export function usageMonths(now: Date, count = 13): string[] {
  return Array.from({ length: count }, (_, i) => {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
  });
}

// 被擋下的比率 = 被擋下 ÷（通過＋重寫後通過＋被擋下）；沒有檢查結果的任務是 null
export function blockedRate(row: Pick<AiUsageTaskRow, 'passed' | 'rewritten' | 'blocked'>): number | null {
  const checked = row.passed + row.rewritten + row.blocked;
  return checked > 0 ? row.blocked / checked : null;
}

export interface LinkResult {
  token: string;
  expires_at: string;
}

export const adminApi = {
  config: () => adminCall<AdminConfig>({ action: 'get_config' }),
  overview: () => adminCall<AdminOverview>({ action: 'get_overview' }),
  errors: (days: 7 | 30, criticalOnly: boolean) => adminCall<AdminErrors>({ action: 'list_errors', days, criticalOnly }),
  // 打開錯誤紀錄就算看過；回傳的是記下之前的狀況
  markErrorsSeen: () => adminCall<{ health_problems: string[] }>({ action: 'mark_errors_seen' }),
  productMetrics: () => adminCall<MetricRow[]>({ action: 'get_product_metrics' }),
  perf: (filter: PerfFilter) => adminCall<AdminPerf>({ action: 'get_perf', ...filter }),
  gates: () => adminCall<AdminGates>({ action: 'get_gates' }),
  engagement: () => adminCall<AdminEngagement>({ action: 'get_engagement' }),
  feedback: (status: FeedbackStatus, limit: number, cursor?: { before: string; beforeId: string }) =>
    adminCall<AdminFeedback[]>({ action: 'list_feedback', status, limit, ...cursor }),
  seasonalCards: () => adminCall<AdminSeasonalCard[]>({ action: 'seasonal_cards' }),
  updateSeasonalCard: (cardId: string, title: string, body: string) =>
    adminCall<null>({ action: 'seasonal_card_update', cardId, title, body }),
  setSeasonalLinkHidden: (linkId: string, hidden: boolean) => adminCall<null>({ action: 'seasonal_link_set_hidden', linkId, hidden }),
  resolveFeedback: (feedbackId: string, reply: string | null) => adminCall<null>({ action: 'resolve_feedback', feedbackId, reply }),
  unmatchedDishes: (status: DishReviewStatus | 'all') => adminCall<UnmatchedDish[]>({ action: 'list_unmatched_dishes', status }),
  reviewDishName: (nameKey: string, status: DishReviewStatus) => adminCall<null>({ action: 'review_dish_name', nameKey, status }),
  aiMatchedDishes: () => adminCall<AiMatchedDish[]>({ action: 'list_ai_matched_dishes' }),
  disputedDishes: () => adminCall<DisputedDish[]>({ action: 'list_disputed_dishes' }),
  correctDish: (name: string, dishId: string) => adminCall<null>({ action: 'correct_dish', name, dishId }),
  users: () => adminCall<AdminUser[]>({ action: 'list_users' }),
  invites: () => adminCall<AdminInvite[]>({ action: 'list_invites' }),
  auditLogs: (before?: string) => adminCall<AuditLog[]>({ action: 'list_audit_logs', limit: 50, before }),
  createInvite: (input: { note: string; befriendInviter: boolean }) =>
    adminCall<{ invite_id: string; token: string; expires_at: string }>({ action: 'create_invite', ...input }),
  regenerateInvite: (inviteId: string) =>
    adminCall<{ invite_id: string; token: string; expires_at: string }>({ action: 'regenerate_invite', inviteId }),
  revokeInvite: (inviteId: string) => adminCall<null>({ action: 'revoke_invite', inviteId }),
  extendInvite: (inviteId: string, days: number) => adminCall<string>({ action: 'extend_invite', inviteId, days }),
  setUserStatus: (userId: string, status: 'active' | 'suspended') => adminCall<null>({ action: 'set_user_status', userId, status }),
  aiUsage: (month?: string) => adminCall<AiUsage>({ action: 'get_ai_usage', month }),
  aiAlerts: (status: AiAlertStatus, before?: string) =>
    adminCall<AiAlert[]>({ action: 'list_ai_alerts', status, limit: 50, before }),
  resolveAiAlert: (alertId: string, resolution: AiAlertResolution) => adminCall<null>({ action: 'resolve_ai_alert', alertId, resolution }),
  setUserAiPaused: (userId: string, paused: boolean) => adminCall<null>({ action: 'set_user_ai_paused', userId, paused }),
  aiProtection: () => adminCall<AiProtectionInfo>({ action: 'get_ai_protection' }),
  // 送出前重讀一次，其他數值用資料庫現在的值（頁面開著的期間可能被 migration 改過）
  updateConsoleHardCap: async (usd: number) => {
    const { protection } = await adminCall<AiProtectionInfo>({ action: 'get_ai_protection' });
    return adminCall<AiProtection>({ action: 'update_ai_protection', protection: withConsoleHardCap(protection, usd) });
  },
  aiModels: () => adminCall<AiModelRow[]>({ action: 'get_ai_models' }),
  updateConfig: (input: { maxUsers?: number; inviteQuota?: number; softDeleteRetentionDays?: number; aiEnabled?: boolean; aiMonthlyBudgetUsd?: number }) =>
    adminCall<{ max_users: number; invite_quota: number; soft_delete_retention_days: number; ai_enabled: boolean; ai_monthly_budget_usd: number }>({
      action: 'update_config',
      ...input,
    }),
};

// 連結格式（02 M）：邀請 /invite/<token>?openExternalBrowser=1。token 是 base64url，不需要再編碼。
export { inviteUrl } from './invite.ts';

// ── 兩步驟驗證（TOTP）──

export type MfaError = 'invalid_code' | 'network';

export async function verifiedTotpFactorId(): Promise<string | null> {
  const { data, error } = await supabase().auth.mfa.listFactors();
  if (error) throw new AdminCallError('network');
  return data.totp[0]?.id ?? null; // data.totp 只含已驗證的
}

export interface TotpEnrollment {
  factorId: string;
  qrCode: string; // SVG 的 data URI
  secret: string;
}

// 開始綁定：先清掉之前沒綁完的（一個帳號同時只留一個）再建立新的
export async function enrollTotp(): Promise<TotpEnrollment> {
  const auth = supabase().auth;
  const { data: factors } = await auth.mfa.listFactors();
  for (const f of factors?.all ?? []) {
    if (f.factor_type === 'totp' && f.status === 'unverified') await auth.mfa.unenroll({ factorId: f.id });
  }
  const { data, error } = await auth.mfa.enroll({ factorType: 'totp' });
  if (error || !data) throw new AdminCallError('network');
  return { factorId: data.id, qrCode: data.totp.qr_code, secret: data.totp.secret };
}

// 驗證碼（綁定時與每次登入）。成功後這個登入階段升級成 aal2，Auth 會換發新的 token。
export async function verifyTotp(factorId: string, code: string): Promise<MfaError | null> {
  const auth = supabase().auth;
  const { data: challenge, error: challengeError } = await auth.mfa.challenge({ factorId });
  if (challengeError || !challenge) return 'network';
  const { error } = await auth.mfa.verify({ factorId, challengeId: challenge.id, code });
  if (!error) return null;
  return error.status && error.status >= 500 ? 'network' : 'invalid_code';
}
