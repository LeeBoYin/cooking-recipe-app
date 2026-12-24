import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { signOut, useSession } from '../../data/auth.ts';
import type { Visibility } from '../../data/cooks.ts';
import { useMySettings, useUpdateSettings } from '../../data/hooks.ts';
import { track } from '../../data/track.ts';
import { t } from '../../i18n/index.ts';
import { Checkbox } from '../../ui/Checkbox.tsx';
import { ListGroup, ListRow } from '../../ui/ListGroup.tsx';
import { Icon } from '../shell/Icon.tsx';
import { Tabs } from '../../ui/Tabs.tsx';
import { applyUpdate, useAppUpdate } from '../../pwa/appUpdate.ts';
import { InstallSheet } from '../../pwa/InstallSheet.tsx';
import { installMode, isIos } from '../../pwa/install.ts';
import { disablePush, enablePush, getPushState, type PushState } from '../../pwa/push.ts';
import { THEME_CHOICES, setTheme, useTheme } from '../../ui/theme.ts';
import { NotifyKinds, notifyOffCount, type NotifyMap } from '../notifications/NotifyKinds.tsx';
import { VisibilitySheet } from '../record/VisibilitySheet.tsx';
import { SubPage } from '../shell/SubPage.tsx';
import { maskEmail } from './maskEmail.ts';

// 設定（02 H）：外觀、分享的預設值、通知開關、封鎖清單、最近刪除、帳號與登出；還沒安裝成 PWA 時多一列「加到主畫面」；有新版還沒換時，最上面多一列「有新版本」。
// 「參與使用統計」的開關朋友試用期間不放（14），欄位與後端的判斷留著，公開上線前加回來。
// 這支手機的推播開關（02 K）：狀態每次進設定頁讀一次；被系統擋住或 iPhone 還沒安裝時，開關換成說明
function PushRow() {
  const [state, setState] = useState<PushState | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [install, setInstall] = useState(false);

  useEffect(() => {
    void getPushState().then(setState);
  }, []);

  if (state === null) return null;

  const toggle = async (on: boolean) => {
    setBusy(true);
    setFailed(false);
    try {
      const next = on ? await enablePush() : await disablePush();
      setState(next);
      // 打開要真的開成功才記
      if (!on || next === 'on') track('push.toggled', { enabled: on });
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };

  if (state === 'unsupported') return <p className="m-0 text-small text-ink-muted">{t('settings.push.unsupported')}</p>;
  if (state === 'needs_install') {
    return (
      <>
        <ListGroup>
          <ListRow chevron label={t('settings.push.label')} value={t('settings.push.howInstall')} onClick={() => setInstall(true)} />
        </ListGroup>
        <p className="m-0 text-small text-ink-muted">{t('settings.push.needsInstall')}</p>
        {install && <InstallSheet onClose={() => setInstall(false)} />}
      </>
    );
  }
  if (state === 'blocked') {
    const how = isIos() ? 'settings.push.blocked.ios' : /Android/i.test(navigator.userAgent) ? 'settings.push.blocked.android' : 'settings.push.blocked.desktop';
    return (
      <div className="flex flex-col gap-1">
        <span className="text-list text-ink">{t('settings.push.label')}</span>
        <p className="m-0 text-small text-ink-muted">{t('settings.push.blocked')}</p>
        <p className="m-0 text-small text-ink-muted">{t(how)}</p>
      </div>
    );
  }
  return (
    <>
      <Checkbox
        checked={state === 'on'}
        onChange={(v) => {
          if (!busy) void toggle(v);
        }}
        label={t('settings.push.label')}
        hint={t(state === 'on' ? 'settings.push.hintOn' : 'settings.push.hintOff')}
      />
      {failed && <p role="alert" className="m-0 text-caption text-error">{t('push.error')}</p>}
    </>
  );
}

export function SettingsPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const settings = useMySettings();
  const update = useUpdateSettings();
  const session = useSession();
  const theme = useTheme();
  const appUpdate = useAppUpdate();
  const [sheet, setSheet] = useState(false);
  // 從通知小卡的「之後在設定裡也能改」過來時，分類先展開
  const [notifyOpen, setNotifyOpen] = useState(() => (location.state as { notifyOpen?: boolean } | null)?.notifyOpen === true);
  const [suggestOpen, setSuggestOpen] = useState(false);
  const [installOpen, setInstallOpen] = useState(false);
  // 還沒從主畫面打開、而且這個瀏覽器能教或能裝，才顯示入口
  const [canInstall] = useState(() => installMode() !== null);

  const s = settings.data;
  const visibility = (s?.default_visibility ?? 'friends') as Visibility;
  const feedOrder = s?.feed_order === 'related' ? 'related' : 'time';
  const suggestMe = s?.suggest_me !== false;
  const showSuggestions = s?.show_suggestions !== false;
  const suggestOff = Number(!suggestMe) + Number(!showSuggestions);
  const notify = (s?.notify ?? { schemaVersion: 1 }) as NotifyMap;
  const notifyOff = notifyOffCount(notify) + Number(notify.seasonal_card === false);

  return (
    <SubPage title={t('settings.title')}>
      <div className="flex flex-col gap-4">
        {appUpdate.ready && (
          <ListGroup>
            <ListRow
              label={t('pwa.settings.ready')}
              value={t(appUpdate.applying ? 'pwa.settings.updating' : 'pwa.settings.update')}
              onClick={appUpdate.applying ? undefined : () => applyUpdate({ force: true })}
            />
          </ListGroup>
        )}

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

        <div className="flex flex-col gap-1.5">
          <span className="text-caption text-ink-muted">{t('settings.feedOrder')}</span>
          <Tabs
            variant="segmented"
            label={t('settings.feedOrder')}
            value={feedOrder}
            onChange={(id) => {
              if (!s || id === feedOrder) return;
              update.mutate({ feed_order: id });
              track('settings.changed', { key: 'feed_order' });
            }}
            items={(['time', 'related'] as const).map((id) => ({ id, label: t(`settings.feedOrder.${id}`) }))}
          />
          <p className="m-0 text-small text-ink-muted">{t(`settings.feedOrder.hint.${feedOrder}`)}</p>
        </div>

        {settings.isError && <p role="alert" className="m-0 text-caption text-error">{t('settings.loadError')}</p>}
        {update.isError && <p role="alert" className="m-0 text-caption text-error">{t('settings.saveError')}</p>}

        <div className="flex flex-col gap-1.5">
          <span className="text-caption text-ink-muted">{t('settings.share')}</span>
          <ListGroup>
            <ListRow
              chevron={Boolean(s)}
              label={t('settings.defaultVisibility')}
              icon={visibility === 'friends' ? 'people' : 'lock'}
              value={t(`record.write.visibility.${visibility}`)}
              onClick={s ? () => setSheet(true) : undefined}
            />
          </ListGroup>
          <p className="m-0 text-small text-ink-muted">{t('settings.defaultVisibility.hint')}</p>
        </div>

        {s && (
          <div className="flex flex-col gap-1.5">
            <span className="text-caption text-ink-muted">{t('settings.suggest')}</span>
            <ListGroup>
              <button
                type="button"
                data-press="fill"
                aria-expanded={suggestOpen}
                aria-controls="suggest-options"
                onClick={() => setSuggestOpen((v) => !v)}
                className="flex min-h-12 w-full items-center gap-3 border-0 bg-transparent px-3 py-2 text-left font-[inherit] text-list text-ink"
              >
                <span className="flex-1">{t('settings.suggest.row')}</span>
                <span className="text-caption text-ink-muted">
                  {suggestOff === 0 ? t('settings.suggest.allOn') : t('settings.suggest.someOff', { count: suggestOff })}
                </span>
                <Icon name={suggestOpen ? 'down' : 'right'} size={18} className="text-ink-muted" />
              </button>
              {suggestOpen && (
                <div id="suggest-options" className="flex flex-col px-3 py-1">
                  <Checkbox
                    checked={suggestMe}
                    onChange={(v) => {
                      update.mutate({ suggest_me: v });
                      track('settings.changed', { key: 'suggest_me' });
                    }}
                    label={t('settings.suggest.me')}
                    hint={t(suggestMe ? 'settings.suggest.me.hintOn' : 'settings.suggest.me.hintOff')}
                  />
                  <Checkbox
                    checked={showSuggestions}
                    onChange={(v) => {
                      update.mutate({ show_suggestions: v });
                      track('settings.changed', { key: 'show_suggestions' });
                    }}
                    label={t('settings.suggest.show')}
                    hint={t(showSuggestions ? 'settings.suggest.show.hintOn' : 'settings.suggest.show.hintOff')}
                  />
                </div>
              )}
            </ListGroup>
          </div>
        )}

        <div className="flex flex-col gap-1.5">
          <span className="text-caption text-ink-muted">{t('settings.notify')}</span>
          <PushRow />
          {s && (
            <ListGroup>
              <button
                type="button"
                data-press="fill"
                aria-expanded={notifyOpen}
                aria-controls="notify-kinds"
                onClick={() => setNotifyOpen((v) => !v)}
                className="flex min-h-12 w-full items-center gap-3 border-0 bg-transparent px-3 py-2 text-left font-[inherit] text-list text-ink"
              >
                <span className="flex-1">{t('settings.notify.kinds')}</span>
                <span className="text-caption text-ink-muted">
                  {notifyOff === 0 ? t('settings.notify.all') : t('settings.notify.someOff', { count: notifyOff })}
                </span>
                <Icon name={notifyOpen ? 'down' : 'right'} size={18} className="text-ink-muted" />
              </button>
              {notifyOpen && (
                <div id="notify-kinds" className="flex flex-col px-3 py-1">
                  <NotifyKinds
                    notify={notify}
                    onChange={(next) => {
                      update.mutate({ notify: next });
                      track('settings.changed', { key: 'notify' });
                    }}
                  />
                  {/* 只管推播：時節卡不進通知中心，推播說明面板也不列 */}
                  <Checkbox
                    checked={notify.seasonal_card !== false}
                    onChange={(v) => {
                      update.mutate({ notify: { ...notify, schemaVersion: 1, seasonal_card: v } });
                      track('settings.changed', { key: 'notify' });
                    }}
                    label={t('settings.notify.seasonalCard')}
                  />
                  <p className="m-0 pb-2 pt-1 text-small text-ink-muted">{t('settings.notify.hint')}</p>
                </div>
              )}
            </ListGroup>
          )}
        </div>

        {canInstall && (
          <ListGroup>
            <ListRow chevron label={t('settings.install')} onClick={() => setInstallOpen(true)} />
          </ListGroup>
        )}

        <ListGroup>
          <ListRow chevron label={t('blocks.title')} icon="lock" onClick={() => void navigate('/blocks')} />
          <ListRow chevron label={t('trash.title')} icon="trash" onClick={() => void navigate('/trash')} />
          <ListRow chevron label={t('feedback.title')} icon="comment" onClick={() => void navigate('/feedback')} />
          <ListRow chevron label={t('privacy.title')} icon="book" onClick={() => void navigate('/privacy')} />
        </ListGroup>

        <ListGroup>
          <ListRow label={t('me.account')} value={session?.user.email ? maskEmail(session.user.email) : undefined} />
          <ListRow danger label={t('signOut')} onClick={() => void signOut()} />
        </ListGroup>
      </div>

      {installOpen && <InstallSheet onClose={() => setInstallOpen(false)} />}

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
