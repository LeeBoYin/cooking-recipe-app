// 帳號：個人設定與暱稱。權限由資料庫的 RLS 判斷，這裡只負責讀寫。
import { supabase } from './supabase.ts';
import type { Row } from './types.ts';

export type UserSettings = Row<'user_settings'>;
export type UserIdentity = Row<'user_identities'>;

// App 可以直接改的設定欄位
export type UserSettingsPatch = Partial<
  Pick<UserSettings, 'analytics_opt_out' | 'default_visibility' | 'feed_order' | 'notify' | 'suggest_me' | 'show_suggestions' | 'onboarding_completed_steps' | 'onboarding_completed_at' | 'seen_hints'>
>;

export async function currentUserId(): Promise<string> {
  const { data, error } = await supabase().auth.getUser();
  if (error) throw error;
  if (!data.user) throw new Error('not_signed_in');
  return data.user.id;
}

export async function getMySettings(): Promise<UserSettings> {
  const userId = await currentUserId();
  const { data, error } = await supabase().from('user_settings').select('*').eq('user_id', userId).single();
  if (error) throw error;
  return data;
}

export async function updateMySettings(patch: UserSettingsPatch): Promise<UserSettings> {
  const userId = await currentUserId();
  const { data, error } = await supabase()
    .from('user_settings')
    .update(patch)
    .eq('user_id', userId)
    .select('*')
    .single();
  if (error) throw error;
  return data;
}

export async function getMyIdentity(): Promise<UserIdentity> {
  const userId = await currentUserId();
  const { data, error } = await supabase().from('user_identities').select('*').eq('user_id', userId).single();
  if (error) throw error;
  return data;
}

// 朋友的暱稱（可見範圍由 RLS 判斷；看不到時是 null）
export async function getIdentityName(userId: string): Promise<string | null> {
  const { data, error } = await supabase().from('user_identities').select('display_name').eq('user_id', userId).maybeSingle();
  if (error) throw error;
  return data?.display_name ?? null;
}

// 暱稱與一句自我介紹一起存；空的自我介紹存成 null
export async function updateProfile(input: { displayName: string; bio: string }): Promise<UserIdentity> {
  const userId = await currentUserId();
  const bio = input.bio.trim();
  const { data, error } = await supabase()
    .from('user_identities')
    .update({ display_name: input.displayName.trim(), bio: bio === '' ? null : bio })
    .eq('user_id', userId)
    .select('*')
    .single();
  if (error) throw error;
  return data;
}

// 刪除後可以復原的天數（系統設定）
export async function getRetentionDays(): Promise<number> {
  const { data, error } = await supabase().rpc('deletion_retention_days');
  if (error) throw error;
  return data;
}

// 各欄位的字數上限（系統設定 app_config.text_limits）
export async function getTextLimits(): Promise<Record<string, number>> {
  const { data, error } = await supabase().rpc('text_limits');
  if (error) throw error;
  return data as Record<string, number>;
}
