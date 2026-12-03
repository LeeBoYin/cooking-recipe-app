import { useNavigate } from 'react-router';
import { t } from '../../i18n/index.ts';
import { Button } from '../../ui/Button.tsx';
import { startRecord } from '../record/startRecord.ts';
import { EmptyState } from '../shell/EmptyState.tsx';
import { PlateIllustration } from '../shell/illustrations/index.tsx';

// 「我的菜」（每一次、每道菜）還沒有紀錄時：說一句，給「發一筆紀錄」（12 第四節）
export function RecordEmpty() {
  const navigate = useNavigate();
  return (
    <EmptyState
      illustration={<PlateIllustration />}
      body={t('mine.empty')}
      action={<Button variant="secondary" onClick={() => startRecord(navigate)}>{t('add.record')}</Button>}
    />
  );
}
