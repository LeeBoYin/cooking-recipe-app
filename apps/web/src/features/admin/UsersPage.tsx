// 朋友 → 使用者（02 N）：目前人數、人數上限與每人的邀請名額在這裡改；清單一人一行，只有帳號資料。
// 平常的狀態不寫，只標例外：管理員、已停用、AI 已暫停。要暫停某人的 AI 在「AI 費用」的異常清單。
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState, type FormEvent } from 'react';
import { adminApi, type AdminUser } from '../../data/admin.ts';
import { relativeTime, t } from '../../i18n/index.ts';
import { ConfirmDialog } from '../../ui/ConfirmDialog.tsx';
import { IconButton } from '../../ui/IconButton.tsx';
import { ListGroup, ListRow } from '../../ui/ListGroup.tsx';
import { Sheet } from '../../ui/Sheet.tsx';
import { btnPrimary, Card, ErrorText, field } from './ui.tsx';

function CapacityCard() {
  const qc = useQueryClient();
  const config = useQuery({ queryKey: ['admin', 'config'], queryFn: adminApi.config });
  const [maxUsers, setMaxUsers] = useState('');
  const [quota, setQuota] = useState('');
  const [saved, setSaved] = useState(false);
  const c = config.data;

  useEffect(() => {
    if (!c) return;
    setMaxUsers(String(c.max_users));
    setQuota(String(c.invite_quota));
  }, [c]);

  // 只送這兩個，其他設定不動
  const save = useMutation({
    mutationFn: () => adminApi.updateConfig({ maxUsers: Number(maxUsers), inviteQuota: Number(quota) }),
    onSuccess: () => {
      setSaved(true);
      void qc.invalidateQueries({ queryKey: ['admin'] });
    },
  });

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    setSaved(false);
    if (!save.isPending) save.mutate();
  }

  const full = c ? c.registered_count + c.pending_invite_count >= c.max_users : false;
  return (
    <Card title={t('admin.settings.capacity.title')}>
      {config.isError ? (
        <ErrorText error={config.error} />
      ) : !c ? (
        <p className="m-0 text-caption text-ink-muted">{t('common.loading')}</p>
      ) : (
        <form onSubmit={onSubmit} className="flex flex-col gap-3">
          <p className={`m-0 text-caption ${full ? 'font-bold text-error' : ''}`}>
            {t('admin.settings.capacity.summary', { registered: c.registered_count, pending: c.pending_invite_count, max: c.max_users })}
          </p>
          <div className="flex flex-wrap items-end gap-3">
            <label className="flex flex-col gap-1">
              <span className="text-small font-bold">{t('admin.settings.maxUsers')}</span>
              <input type="number" min={1} max={1000} required value={maxUsers} onChange={(e) => setMaxUsers(e.target.value)} className={`${field} w-24`} />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-small font-bold">{t('admin.settings.inviteQuota')}</span>
              <input type="number" min={0} max={100} required value={quota} onChange={(e) => setQuota(e.target.value)} className={`${field} w-24`} />
            </label>
            <button type="submit" disabled={save.isPending} className={btnPrimary}>{t('admin.save')}</button>
            {saved && <span role="status" className="self-center text-caption text-ink-muted">{t('admin.settings.saved')}</span>}
          </div>
          <p className="m-0 text-small text-ink-muted">{t('admin.settings.inviteQuotaHint')}</p>
          {save.isError && <ErrorText error={save.error} />}
        </form>
      )}
    </Card>
  );
}

const tag = 'shrink-0 rounded-full px-2 py-0.5 text-small font-bold';

function UserRow({ user }: { user: AdminUser }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState<'menu' | 'suspend' | null>(null);
  const refresh = () => void qc.invalidateQueries({ queryKey: ['admin'] });
  const suspended = user.status === 'suspended';
  const status = useMutation({ mutationFn: () => adminApi.setUserStatus(user.user_id, suspended ? 'active' : 'suspended'), onSuccess: refresh });
  const aiResume = useMutation({ mutationFn: () => adminApi.setUserAiPaused(user.user_id, false), onSuccess: refresh });
  const isAdmin = user.role === 'system_admin';
  const name = user.display_name ?? '—';
  const failure = [status, aiResume].find((m) => m.isError)?.error;

  return (
    <li className="border-t border-divider py-1.5 first:border-t-0">
      <div className="flex min-h-11 items-center gap-2">
        <div className="flex min-w-0 flex-1 flex-col md:flex-row md:items-center md:gap-4">
          <div className="flex min-w-0 items-center gap-2 md:w-60 md:shrink-0">
            <span className="truncate font-bold">{name}</span>
            {isAdmin && <span className={`${tag} bg-brand-soft`}>{t('admin.user.admin')}</span>}
            {suspended && <span className={`${tag} bg-divider text-error`}>{t('admin.user.status.suspended')}</span>}
            {user.ai_paused && <span className={`${tag} bg-brand-soft`}>{t('admin.ai.alerts.paused')}</span>}
          </div>
          <div className="flex min-w-0 flex-1 gap-3 text-small text-ink-muted">
            <span className="min-w-0 flex-1 truncate" title={user.email}>{user.email}</span>
            <span className="shrink-0">{user.last_active_at ? relativeTime(user.last_active_at) : t('admin.user.neverActive')}</span>
            <span className="shrink-0">{t('admin.user.invites', { count: user.invite_remaining })}</span>
          </div>
        </div>
        {!isAdmin || user.ai_paused ? (
          <IconButton icon="more" label={t('admin.user.more', { name })} onClick={() => setOpen('menu')} />
        ) : (
          <span aria-hidden className="w-11 shrink-0" />
        )}
      </div>
      {failure !== undefined && <ErrorText error={failure} />}
      {open === 'menu' && (
        <Sheet label={t('admin.user.more', { name })} onClose={() => setOpen(null)}>
          {(close) => (
            <ListGroup>
              {user.ai_paused && (
                <ListRow
                  label={t('admin.ai.resume')}
                  onClick={() => {
                    close();
                    aiResume.mutate();
                  }}
                />
              )}
              {!isAdmin && suspended && (
                <ListRow
                  label={t('admin.user.restore')}
                  onClick={() => {
                    close();
                    status.mutate();
                  }}
                />
              )}
              {!isAdmin && !suspended && <ListRow label={t('admin.user.suspend')} danger onClick={() => setOpen('suspend')} />}
            </ListGroup>
          )}
        </Sheet>
      )}
      {open === 'suspend' && (
        <ConfirmDialog
          title={t('admin.user.suspendTitle', { name })}
          body={t('admin.user.suspendConfirm')}
          cancelLabel={t('common.cancel')}
          confirmLabel={t('admin.user.suspend')}
          onConfirm={(close) => {
            close();
            status.mutate();
          }}
          onClose={() => setOpen(null)}
        />
      )}
    </li>
  );
}

export function UsersPage() {
  const users = useQuery({ queryKey: ['admin', 'users'], queryFn: adminApi.users });

  return (
    <div className="flex flex-col gap-4">
      <CapacityCard />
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
