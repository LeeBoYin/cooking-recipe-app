import { useState } from 'react';
import { t } from '../../i18n/index.ts';
import { ConfirmDialog } from '../../ui/ConfirmDialog.tsx';
import { IconButton } from '../../ui/IconButton.tsx';
import { ListGroup, ListRow } from '../../ui/ListGroup.tsx';
import { Sheet } from '../../ui/Sheet.tsx';

// 發紀錄第一步（5a-0、5a）頂端列右邊的「選項」（17〈發紀錄的兩步〉）：
// 「存草稿並離開」（已經有照片時才有）、「放棄這篇」（error 紅字；要不要先確認由 needConfirm 決定）。
export type FirstStepMenuProps = {
  canSaveDraft: boolean;
  needConfirm: boolean;
  busy: boolean;
  onSaveDraft: () => void;
  // 回傳 true 時收起確認框（別台裝置動過這份草稿）
  onDiscard: () => unknown;
};

export function FirstStepMenu({ canSaveDraft, needConfirm, busy, onSaveDraft, onDiscard }: FirstStepMenuProps) {
  const [menu, setMenu] = useState<'more' | 'discard' | null>(null);
  return (
    <>
      <IconButton icon="more" label={t('record.write.more')} onClick={() => setMenu('more')} />
      {menu === 'more' && (
        <Sheet label={t('record.write.more')} onClose={() => setMenu(null)}>
          {(close) => (
            <ListGroup>
              {canSaveDraft && (
                <ListRow
                  label={t('record.write.saveDraft')}
                  icon="edit"
                  onClick={() => {
                    close();
                    onSaveDraft();
                  }}
                />
              )}
              <ListRow
                label={t('record.first.discard')}
                icon="trash"
                danger
                onClick={() => {
                  if (needConfirm) setMenu('discard');
                  else {
                    close();
                    void onDiscard();
                  }
                }}
              />
            </ListGroup>
          )}
        </Sheet>
      )}
      {menu === 'discard' && (
        <ConfirmDialog
          title={t('record.first.discardTitle')}
          body={t('record.write.deleteWarn')}
          cancelLabel={t('record.write.deleteCancel')}
          confirmLabel={t('record.first.discardConfirm')}
          busy={busy}
          onConfirm={(close) => void Promise.resolve(onDiscard()).then((stale) => stale === true && close())}
          onClose={() => setMenu(null)}
        />
      )}
    </>
  );
}
