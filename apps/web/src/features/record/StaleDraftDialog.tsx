import { t } from '../../i18n/index.ts';
import { ConfirmDialog } from '../../ui/ConfirmDialog.tsx';
import type { DraftStale } from './draftSync.ts';

// 這份草稿在別的裝置發佈、改過或丟掉了。取消是留在這頁（還能複製打到一半的字），怎麼樣都不會存、不會刪
export function StaleDraftDialog({ kind, onLeave, onClose }: { kind: DraftStale; onLeave: () => void; onClose: () => void }) {
  return (
    <ConfirmDialog
      title={t(`record.stale.${kind}.title`)}
      body={t(`record.stale.${kind}.body`)}
      // 改過的：重新載入是主要動作；另外兩種只能離開
      primary={kind === 'changed' ? { label: t('record.stale.reload'), onClick: () => window.location.reload() } : undefined}
      confirmLabel={t('record.stale.leave')}
      cancelLabel={t('record.stale.stay')}
      onConfirm={onLeave}
      onClose={onClose}
    />
  );
}
