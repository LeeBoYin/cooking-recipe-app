// 「我的」頁的開關：標成快用完了時，順便加到購物清單。切了就存。
import { FormattedMessage, useIntl } from 'react-intl';
import { useMySettings, useUpdateSettings } from '../../data/hooks.ts';
import { track } from '../../data/track.ts';
import { Switch } from '../../ui/Switch.tsx';
import { useToast } from '../shell/Toast.tsx';

export function RunningLowRow() {
  const intl = useIntl();
  const toast = useToast();
  const settings = useMySettings();
  const update = useUpdateSettings();
  return (
    <label className="flex min-h-[52px] items-center gap-3 border-b border-line-soft px-3 py-2 text-body text-ink last:border-b-0">
      <span className="flex-1"><FormattedMessage id="me.runningLowToShopping" /></span>
      <Switch
        checked={settings.data?.running_low_to_shopping ?? false}
        disabled={!settings.data}
        onChange={(running_low_to_shopping) => {
          track('settings.changed', { key: 'running_low_to_shopping' });
          update.mutate(
            { running_low_to_shopping },
            { onError: () => toast(intl.formatMessage({ id: 'settings.saveError' })) },
          );
        }}
      />
    </label>
  );
}
