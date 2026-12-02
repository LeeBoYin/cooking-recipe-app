import type { CookError } from '../../data/cooks.ts';
import { t } from '../../i18n/index.ts';

// 「用了」不合規則（source_invalid）的提示：原因是 too_late、too_many、duplicate、cycle，其餘一律「這筆紀錄不能用」
export function sourceInvalidMessage(e: CookError): string {
  switch (e.detail.field) {
    case 'too_late':
      return t('record.sources.invalid.too_late');
    case 'too_many':
      return t('record.sources.invalid.too_many');
    case 'cycle':
      return t('record.sources.invalid.cycle');
    case 'duplicate':
      return t('record.sources.invalid.duplicate');
    default:
      return t('record.sources.invalid');
  }
}
