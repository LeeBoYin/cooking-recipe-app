import { t } from '../../i18n/index.ts';

// 還沒做的畫面
export function Placeholder() {
  return (
    <p className="m-0 pt-16 text-center text-caption text-ink-muted">
      {t('placeholder.soon')}
    </p>
  );
}
