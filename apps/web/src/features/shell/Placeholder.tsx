import { FormattedMessage } from 'react-intl';

// 還沒做的畫面
export function Placeholder() {
  return (
    <p className="m-0 pt-16 text-center text-caption text-ink-muted">
      <FormattedMessage id="placeholder.soon" />
    </p>
  );
}
