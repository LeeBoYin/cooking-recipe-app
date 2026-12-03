import { useState } from 'react';
import { useNavigate } from 'react-router';
import { signOut, useSession } from '../../data/auth.ts';
import type { Visibility } from '../../data/cooks.ts';
import { useMySettings, useUpdateSettings } from '../../data/hooks.ts';
import { track } from '../../data/track.ts';
import { t } from '../../i18n/index.ts';
import { Checkbox } from '../../ui/Checkbox.tsx';
import { ListGroup, ListRow } from '../../ui/ListGroup.tsx';
import { Tabs } from '../../ui/Tabs.tsx';
import { THEME_CHOICES, setTheme, useTheme } from '../../ui/theme.ts';
import { VisibilitySheet } from '../record/VisibilitySheet.tsx';
import { SubPage } from '../shell/SubPage.tsx';
import { maskEmail } from './maskEmail.ts';

// 設定（02 H）：外觀、分享的預設值、通知開關、參與使用統計、封鎖清單、最近刪除、帳號與登出。
// 通知開關：畫面上一列對應一或兩個通知類型（接著做與收下、留言與回覆合成一列）；沒設定的預設開啟
const NOTIFY_ROWS = [
  { label: 'settings.notify.wish', keys: ['wish_your_cook'] },
  { label: 'settings.notify.continued', keys: ['continued_your_cook', 'adopted_your_cook'] },
  { label: 'settings.notify.comment', keys: ['comment', 'comment_reply'] },
  { label: 'settings.notify.invitee', keys: ['invitee_joined'] },
  { label: 'settings.notify.friendRequest', keys: ['friend_request'] },
] as const;

export function SettingsPage() {
  const navigate = useNavigate();
  const settings = useMySettings();
  const update = useUpdateSettings();
  const session = useSession();
  const theme = useTheme();
  const [sheet, setSheet] = useState(false);

  const s = settings.data;
  const visibility = (s?.default_visibility ?? 'friends') as Visibility;
  const notify = (s?.notify ?? { schemaVersion: 1 }) as Record<string, boolean | number>;

  return (
    <SubPage title={t('settings.title')}>
      <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-1.5">
          <span className="text-caption text-ink-muted">{t('theme.label')}</span>
          <Tabs
            variant="segmented"
            label={t('theme.label')}
            value={theme}
            onChange={(id) => {
              setTheme(id);
              track('settings.changed', { key: 'theme' });
            }}
            items={THEME_CHOICES.map((id) => ({ id, label: t(`theme.${id}`) }))}
          />
        </div>

        {settings.isError && <p role="alert" className="m-0 text-caption text-error">{t('settings.loadError')}</p>}
        {update.isError && <p role="alert" className="m-0 text-caption text-error">{t('settings.saveError')}</p>}

        <div className="flex flex-col gap-1.5">
          <span className="text-caption text-ink-muted">{t('settings.share')}</span>
          <ListGroup>
            <ListRow
              label={t('settings.defaultVisibility')}
              icon={visibility === 'friends' ? 'people' : 'lock'}
              value={t(`record.write.visibility.${visibility}`)}
              onClick={s ? () => setSheet(true) : undefined}
            />
          </ListGroup>
          <p className="m-0 text-small text-ink-muted">{t('settings.defaultVisibility.hint')}</p>
        </div>

        <div className="flex flex-col gap-1.5">
          <span className="text-caption text-ink-muted">{t('settings.notify')}</span>
          {s &&
            NOTIFY_ROWS.map((row) => (
              <Checkbox
                key={row.label}
                checked={notify[row.keys[0]] !== false}
                onChange={(v) => {
                  update.mutate({ notify: { ...notify, schemaVersion: 1, ...Object.fromEntries(row.keys.map((k) => [k, v])) } });
                  track('settings.changed', { key: 'notify' });
                }}
                label={t(row.label)}
              />
            ))}
          <p className="m-0 text-small text-ink-muted">{t('settings.notify.hint')}</p>
        </div>

        <div className="flex flex-col gap-1.5">
          <span className="text-caption text-ink-muted">{t('settings.privacy')}</span>
          {s && (
            <Checkbox
              checked={!s.analytics_opt_out}
              onChange={(v) => {
                update.mutate({ analytics_opt_out: !v });
                track('settings.changed', { key: 'analytics' });
              }}
              label={t('settings.analytics')}
              hint={t('settings.analytics.hint')}
            />
          )}
        </div>

        <ListGroup>
          <ListRow label={t('blocks.title')} icon="lock" onClick={() => void navigate('/blocks')} />
          <ListRow label={t('trash.title')} icon="trash" onClick={() => void navigate('/trash')} />
        </ListGroup>

        <ListGroup>
          <ListRow label={t('me.account')} value={session?.user.email ? maskEmail(session.user.email) : undefined} />
          <ListRow danger label={t('signOut')} onClick={() => void signOut()} />
        </ListGroup>
      </div>

      {sheet && (
        <VisibilitySheet
          value={visibility}
          title={t('settings.defaultVisibility')}
          onPick={(v) => {
            update.mutate({ default_visibility: v });
            track('settings.changed', { key: 'default_visibility' });
          }}
          onClose={() => setSheet(false)}
        />
      )}
    </SubPage>
  );
}
