import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { befriendViaInvite, type BefriendResult } from '../../data/invite.ts';
import { t } from '../../i18n/index.ts';
import { Button } from '../../ui/Button.tsx';
import { AuthLayout } from './AuthLayout.tsx';

// 已經有帳號的人打開邀請連結（02 M）：直接和邀請者成為好友，連結不會用掉、不占名額。
export function JoinInvitePage() {
  const { token = '' } = useParams();
  const navigate = useNavigate();
  const [result, setResult] = useState<BefriendResult | null>(null);
  const started = useRef(false);

  useEffect(() => {
    // 只呼叫一次（開發模式的重複執行也不重打）
    if (started.current) return;
    started.current = true;
    void befriendViaInvite(token).then(setResult);
  }, [token]);

  if (!result) return <AuthLayout title={t('common.loading')}>{null}</AuthLayout>;
  const key = result === 'befriended' ? 'join.befriended' : result === 'noop' ? 'join.noop' : result === 'network' ? 'join.network' : 'join.invalid';
  return (
    <AuthLayout title={t(`${key}.title`)}>
      <p className="m-0 text-center text-list leading-relaxed text-ink-muted">{t(`${key}.body`)}</p>
      <Button onClick={() => void navigate('/', { replace: true })}>{t('join.home')}</Button>
    </AuthLayout>
  );
}
