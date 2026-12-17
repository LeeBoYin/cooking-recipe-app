// 登入狀態。M0 只有密碼登入；不開放註冊，帳號由管理員建立（M1a 起經邀請）。
import type { Session } from '@supabase/supabase-js';
import { useEffect, useState } from 'react';
import { clearPhotoUrlCache } from './photos.ts';
import { supabase } from './supabase.ts';

export type SignInError = 'invalid_credentials' | 'network' | 'unknown';

export async function signIn(email: string, password: string): Promise<SignInError | null> {
  try {
    const { error } = await supabase().auth.signInWithPassword({ email: email.trim(), password });
    if (!error) return null;
    if (error.code === 'invalid_credentials') return 'invalid_credentials';
    if (error.status === 0 || error.name === 'AuthRetryableFetchError') return 'network';
    return 'unknown';
  } catch {
    return 'network';
  }
}

// 離開帳號時要清手機上的暫存（features/shell/lastScreen.ts 掛上）。leftAccount：登入狀態真的沒了或換了人
let onLeave: (leftAccount: boolean) => void = () => undefined;
export const setLeaveHandler = (handler: typeof onLeave) => void (onLeave = handler);

export async function signOut(): Promise<void> {
  clearPhotoUrlCache();
  onLeave(false);
  await supabase().auth.signOut();
}

// 上一次讀到的登入狀態。之後掛載的畫面第一格就用它：返回清單時內容要馬上畫出來，
// 頁面才夠高、捲得回原本的位置
let lastSession: Session | null | undefined;

// undefined：還在讀取；null：沒有登入
export function useSession(): Session | null | undefined {
  const [session, setSession] = useState(lastSession);

  useEffect(() => {
    const auth = supabase().auth;
    const update = (next: Session | null) => {
      const leftAccount = !!lastSession && lastSession.user.id !== next?.user.id;
      lastSession = next;
      if (next === null) clearPhotoUrlCache();
      if (next === null || leftAccount) onLeave(leftAccount);
      setSession(next);
    };
    void auth.getSession().then(({ data }) => update(data.session));
    const { data } = auth.onAuthStateChange((_event, next) => update(next));
    return () => data.subscription.unsubscribe();
  }, []);

  return session;
}
