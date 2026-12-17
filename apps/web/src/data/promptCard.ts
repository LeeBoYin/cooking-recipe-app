// 動態的「加到主畫面」「通知」提醒小卡（02 G〈安裝與通知的提醒卡片〉）：要不要出現由資料庫決定
import { supabase } from './supabase.ts';

export type PromptKind = 'install' | 'push';

// asked：這支手機問過推播了（說明面板或小卡）。expired：這次讀取才發現滿 7 天自己收起
export async function loadPromptCard(kind: PromptKind, asked: boolean): Promise<{ show: boolean; expired: boolean }> {
  const { data, error } = await supabase().rpc('prompt_card', { p_kind: kind, p_asked: asked });
  if (error) throw error;
  return data as unknown as { show: boolean; expired: boolean };
}

// 卡片畫出來時呼叫；回 true 代表這次才開始算一次
export async function showPromptCard(kind: PromptKind): Promise<boolean> {
  const { data, error } = await supabase().rpc('show_prompt_card', { p_kind: kind });
  if (error) throw error;
  return data === true;
}

// done：已經開好了，之後不再出現
export async function closePromptCard(kind: PromptKind, done = false): Promise<void> {
  const { error } = await supabase().rpc('close_prompt_card', { p_kind: kind, p_done: done });
  if (error) throw error;
}
