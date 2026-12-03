import { useEffect } from 'react';
import { useNavigate, useParams } from 'react-router';
import { rememberFriendLinkToken, takePendingFriendLinkToken } from '../../data/friends.ts';
import { t } from '../../i18n/index.ts';
import { SignInPage } from '../auth/SignInPage.tsx';

// 還沒登入的人打開好友連結：先把 token 記在這台手機，顯示登入頁；登入完（Google 會導回首頁）由 PendingFriendLink 接著走
export function SignInForFriendLink() {
  const { token = '' } = useParams();
  useEffect(() => {
    if (token) rememberFriendLinkToken(token);
  }, [token]);
  return <SignInPage notice={t('signIn.friendLinkNotice')} />;
}

// 登入後放在路由旁：有記著的好友連結，就帶去加好友的畫面（只走一次）
export function PendingFriendLink() {
  const navigate = useNavigate();
  useEffect(() => {
    const token = takePendingFriendLinkToken();
    if (token) void navigate(`/friend/${encodeURIComponent(token)}`, { replace: true });
  }, [navigate]);
  return null;
}
