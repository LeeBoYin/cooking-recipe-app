import { useState } from 'react';
import { FormattedMessage, useIntl } from 'react-intl';
import { Link, Outlet } from 'react-router';
import { useCurrentKitchen } from '../../data/hooks.ts';
import { Icon } from '../shell/Icon.tsx';
import { SegmentNav } from '../shell/SegmentNav.tsx';
import { KitchenSwitcher } from './KitchenSwitcher.tsx';

// 廚房：第一行是目前所在的廚房（點一下切換）和廚房設定，第二行切換「食材｜廚具｜購物清單」（17 廚房頁頂端）
export function KitchenPage() {
  const intl = useIntl();
  const { kitchen, error } = useCurrentKitchen();
  const [switching, setSwitching] = useState(false);
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-3">
        <h1 className="m-0 min-w-0 flex-1 font-round text-heading leading-tight font-bold">
          {kitchen ? (
            <button
              type="button"
              aria-haspopup="dialog"
              aria-label={intl.formatMessage({ id: 'kitchen.switch.aria' }, { name: kitchen.name })}
              onClick={() => setSwitching(true)}
              className="flex min-h-11 max-w-full items-center gap-1 border-0 bg-transparent p-0 font-[inherit] text-[length:inherit] font-bold text-ink"
            >
              <span className="truncate">{kitchen.name}</span>
              <Icon name="down" size={20} className="shrink-0" />
            </button>
          ) : error ? (
            <FormattedMessage id="home.loadError" />
          ) : (
            <FormattedMessage id="common.loading" />
          )}
        </h1>
        {kitchen && (
          <Link
            to="/kitchen/settings"
            aria-label={intl.formatMessage({ id: 'kitchen.settings.title' })}
            className="flex size-11 shrink-0 items-center justify-center rounded-card bg-transparent text-ink"
          >
            <Icon name="gear" />
          </Link>
        )}
      </div>
      <SegmentNav
        fill
        ariaLabel={intl.formatMessage({ id: 'kitchen.tabs.aria' })}
        items={[
          { to: '/kitchen', end: true, label: <FormattedMessage id="kitchen.tab.pantry" /> },
          { to: '/kitchen/equipment', label: <FormattedMessage id="kitchen.tab.equipment" /> },
          { to: '/kitchen/shopping', label: <FormattedMessage id="kitchen.tab.shopping" /> },
        ]}
      />
      <Outlet />
      {switching && <KitchenSwitcher currentId={kitchen?.id} onClose={() => setSwitching(false)} />}
    </div>
  );
}
