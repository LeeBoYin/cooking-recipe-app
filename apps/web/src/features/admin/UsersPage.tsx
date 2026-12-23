// 使用者與邀請 ②：使用者清單。只有帳號資料，沒有任何使用者的食譜、食材、照片。
// 可以停用、恢復帳號。AI 被暫停的人標出來、在這裡恢復；要暫停在「AI 用量」頁的異常清單。
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { adminApi, type AdminUser } from '../../data/admin.ts';
import { formatDate, t } from '../../i18n/index.ts';
import { btn, btnDanger, Card, ErrorText } from './ui.tsx';

function UserRow({ user }: { user: AdminUser }) {
  const qc = useQueryClient();
  const refresh = () => void qc.invalidateQueries({ queryKey: ['admin'] });
  const suspended = user.status === 'suspended';
  const status = useMutation({ mutationFn: () => adminApi.setUserStatus(user.user_id, suspended ? 'active' : 'suspended'), onSuccess: refresh });
  const aiResume = useMutation({ mutationFn: () => adminApi.setUserAiPaused(user.user_id, false), onSuccess: refresh });
  const isAdmin = user.role === 'system_admin';
  const failure = [status, aiResume].find((m) => m.isError)?.error;

  return (
    <li className="flex flex-col gap-2 border-t border-divider py-3 first:border-t-0">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span className="font-bold">{user.display_name ?? '—'}</span>
        <span className="min-w-0 text-caption break-all text-ink-muted">{user.email}</span>
        {isAdmin && <span className="rounded-full bg-brand-soft px-2 py-0.5 text-small font-bold">{t('admin.user.admin')}</span>}
        {user.ai_paused && <span className="rounded-full bg-brand-soft px-2 py-0.5 text-small font-bold">{t('admin.ai.alerts.paused')}</span>}
        <span className={`rounded-full px-2 py-0.5 text-small font-bold ${suspended ? 'bg-divider text-error' : 'bg-surface-2 text-ink-muted'}`}>
          {t(`admin.user.status.${user.status}`)}
        </span>
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-small text-ink-muted">
        <span>{t('admin.user.createdAt', { date: formatDate(user.created_at, { dateStyle: 'medium' }) })}</span>
        <span>
          {user.last_active_at ? (
            t('admin.user.lastActive', { date: formatDate(user.last_active_at, { dateStyle: 'medium', timeStyle: 'short' }) })
          ) : (
            t('admin.user.neverActive')
          )}
        </span>
        {user.accepted_via && <span>{t(`admin.user.via.${user.accepted_via}`)}</span>}
        <span>{t('admin.user.inviteRemaining', { count: user.invite_remaining })}</span>
      </div>
      {!isAdmin && (
        <div className="flex flex-wrap gap-2">
          {user.ai_paused && (
            <button type="button" className={btn} disabled={aiResume.isPending} onClick={() => aiResume.mutate()}>
              {t('admin.ai.resume')}
            </button>
          )}
          {suspended ? (
            <button type="button" className={btn} disabled={status.isPending} onClick={() => status.mutate()}>
              {t('admin.user.restore')}
            </button>
          ) : (
            <button
              type="button"
              className={btnDanger}
              disabled={status.isPending}
              onClick={() => window.confirm(t('admin.user.suspendConfirm')) && status.mutate()}
            >
              {t('admin.user.suspend')}
            </button>
          )}
        </div>
      )}
      {failure !== undefined && <ErrorText error={failure} />}
    </li>
  );
}

export function UsersPage() {
  const users = useQuery({ queryKey: ['admin', 'users'], queryFn: adminApi.users });

  return (
    <div className="flex flex-col gap-4">
      <Card title={t('admin.user.list.title')}>
        {users.isError ? (
          <ErrorText error={users.error} />
        ) : users.isPending ? (
          <p className="m-0 text-caption text-ink-muted">{t('common.loading')}</p>
        ) : (
          <ul className="m-0 list-none p-0">
            {users.data.map((u) => (
              <UserRow key={u.user_id} user={u} />
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
