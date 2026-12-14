// 「複製還沒處理的」（02 N）：整理成純文字，貼給 Claude 整理進開發待辦。不放暱稱，也不放任何識別資料。
import type { AdminFeedback } from '../../data/admin.ts';
import { formatDate, t } from '../../i18n/index.ts';

export function feedbackText(items: AdminFeedback[]): string {
  return items
    .map((f, i) =>
      [
        t('admin.feedback.text.head', {
          n: i + 1,
          kind: t(`feedback.kind.${f.kind}`),
          date: formatDate(f.created_at, { year: 'numeric', month: '2-digit', day: '2-digit' }),
          version: f.app_version,
          platform: t(`admin.feedback.platform.${f.platform}`),
          count: f.screenshot_count,
        }),
        f.message,
      ].join('\n'),
    )
    .join('\n\n');
}
