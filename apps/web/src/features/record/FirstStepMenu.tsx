import { useState } from 'react';
import { t } from '../../i18n/index.ts';
import { Button } from '../../ui/Button.tsx';
import { IconButton } from '../../ui/IconButton.tsx';
import { ListGroup, ListRow } from '../../ui/ListGroup.tsx';
import { Sheet } from '../../ui/Sheet.tsx';

// 發紀錄第一步（5a-0、5a）頂端列右邊的「⋯」（17〈發紀錄的兩步〉）：
// 「存草稿並離開」（已經有照片時才有）、「放棄這篇」（error 紅字；要不要先確認由 needConfirm 決定）。
export type FirstStepMenuProps = {
  canSaveDraft: boolean;
  needConfirm: boolean;
  busy: boolean;
  onSaveDraft: () => void;
  onDiscard: () => void | Promise<void>;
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
        <Sheet label={t('record.first.discardTitle')} onClose={() => setMenu(null)} locked={busy}>
          {(close) => (
            <div className="flex flex-col gap-3">
              <h2 className="m-0 text-card-title font-bold">{t('record.first.discardTitle')}</h2>
              <p className="m-0 text-body text-ink-muted">{t('record.write.deleteWarn')}</p>
              <Button variant="secondary" className="!text-error" disabled={busy} onClick={() => void onDiscard()}>
                {t('record.first.discardConfirm')}
              </Button>
              <Button variant="text" disabled={busy} onClick={close}>{t('record.write.deleteCancel')}</Button>
            </div>
          )}
        </Sheet>
      )}
    </>
  );
}
