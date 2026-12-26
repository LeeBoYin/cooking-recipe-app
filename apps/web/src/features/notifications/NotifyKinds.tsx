import { t } from '../../i18n/index.ts';
import { Checkbox } from '../../ui/Checkbox.tsx';

// 通知分類的勾選框（02 K）：設定頁、推播說明面板、開好之後的小卡共用。
// 畫面上一列對應一到幾個通知類型（接著做與收下、留言與回覆合成一列）；沒設定的預設開啟
const NOTIFY_ROWS = [
  { label: 'settings.notify.wish', keys: ['wish_your_cook'] },
  { label: 'settings.notify.continued', keys: ['continued_your_cook', 'adopted_your_cook'] },
  { label: 'settings.notify.comment', keys: ['comment', 'comment_reply', 'comment_reaction'] },
  { label: 'settings.notify.reaction', keys: ['reaction'] },
  { label: 'settings.notify.invitee', keys: ['invitee_joined'] },
  { label: 'settings.notify.friendRequest', keys: ['friend_request'] },
  { label: 'settings.notify.lookInvite', keys: ['look_invite'] },
  { label: 'settings.notify.firstShare', keys: ['first_share'] },
  { label: 'settings.notify.joinRequest', keys: ['join_request'] },
] as const;

export type NotifyMap = Record<string, boolean | number>;

export const notifyOffCount = (notify: NotifyMap) => NOTIFY_ROWS.filter((row) => notify[row.keys[0]] === false).length;

export function NotifyKinds({ notify, onChange }: { notify: NotifyMap; onChange: (next: NotifyMap) => void }) {
  return (
    <>
      {NOTIFY_ROWS.map((row) => (
        <Checkbox
          key={row.label}
          checked={notify[row.keys[0]] !== false}
          onChange={(v) => onChange({ ...notify, schemaVersion: 1, ...Object.fromEntries(row.keys.map((k) => [k, v])) })}
          label={t(row.label)}
        />
      ))}
    </>
  );
}
