import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router';
import { listMyDishes } from '../../data/cooks.ts';
import { useMySettings } from '../../data/hooks.ts';
import { t } from '../../i18n/index.ts';
import { Button } from '../../ui/Button.tsx';
import { startRecord } from '../record/startRecord.ts';
import { Icon } from '../shell/Icon.tsx';

const DISMISS_KEY = 'zhusha.firstCookCard.dismissed';

function readDismissed(): boolean {
  try {
    return localStorage.getItem(DISMISS_KEY) === '1';
  } catch {
    return false;
  }
}

// 「我」頁的新手卡片（12 第四節）：新手引導的「發第一道菜」沒做、而且還沒有任何紀錄時，放一張溫和的卡片。
// 可以關掉（記在這支手機）；沒有紅點、沒有數字、不推播。
export function FirstCookCard() {
  const navigate = useNavigate();
  const settings = useMySettings();
  const dishes = useQuery({ queryKey: ['my-dishes'], queryFn: listMyDishes });
  const [dismissed, setDismissed] = useState(readDismissed);

  const pending = settings.data !== undefined && !settings.data.onboarding_completed_steps.includes('first_cook');
  if (dismissed || !pending || !dishes.data || dishes.data.length > 0) return null;

  const dismiss = () => {
    try {
      localStorage.setItem(DISMISS_KEY, '1');
    } catch {
      /* 存不了就只關這一次 */
    }
    setDismissed(true);
  };

  return (
    <div className="flex items-start gap-2 rounded-card bg-surface p-3">
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <b className="text-list">{t('me.firstCook.title')}</b>
        <span className="text-caption text-ink-muted">{t('me.firstCook.body')}</span>
        <Button variant="secondary" className="h-11 self-start" onClick={() => startRecord(navigate)}>
          {t('me.firstCook.action')}
        </Button>
      </div>
      <button
        type="button"
        aria-label={t('common.close')}
        onClick={dismiss}
        className="flex size-11 shrink-0 items-center justify-center border-0 bg-transparent text-ink-muted"
      >
        <Icon name="close" size={20} />
      </button>
    </div>
  );
}
