import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'react-router';
import { forgetInviteToken, openInvite, rememberInviteToken } from '../../data/invite.ts';
import { LandingPage, type LandingInviteState } from '../landing/LandingPage.tsx';

// 打開邀請連結（02 M、12）：先顯示受邀版 Landing Page（品牌故事＋邀請者近期料理預覽），
// 註冊前不卡關，由 Landing Page 直接用 Google 加入，登入後再走新手引導與加到主畫面。
export function InvitePage() {
  const { token = '' } = useParams();
  const [state, setState] = useState<LandingInviteState>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    setState({ kind: 'loading' });
    // 一打開就記下 token：之後不管走哪個登入按鈕（含右上角的「登入」、結果回來前就按）都認得到這份邀請
    rememberInviteToken(token);
    void openInvite(token, { retry: attempt > 0 }).then((r) => {
      if (!live) return;
      // 確定不能用的連結不留；只是網路失敗就留著
      if (!r.ok && r.error !== 'network' && r.error !== 'unknown') forgetInviteToken();
      setState(r.ok ? { kind: 'valid', token, invite: r.value } : { kind: 'error', error: r.error });
    });
    return () => {
      live = false;
    };
  }, [token, attempt]);

  const onRetry = useCallback(() => setAttempt((n) => n + 1), []);
  return <LandingPage inviteState={state} onRetryInvite={onRetry} />;
}
