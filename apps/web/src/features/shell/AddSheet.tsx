import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router';
import { listDrafts } from '../../data/cooks.ts';
import { t } from '../../i18n/index.ts';
import { ListGroup, ListRow } from '../../ui/ListGroup.tsx';
import { Sheet } from '../../ui/Sheet.tsx';
import { startRecord } from '../record/startRecord.ts';
import { WishSheet } from '../wish/WishSheet.tsx';

// 「＋」打開的面板：發一筆紀錄、新增想做（02 資訊架構）。
// 按「發一筆紀錄」直接開系統的照片選擇器（02 A）；有寫到一半的草稿時多一列可以接著寫。
export function AddSheet({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate();
  const [wishing, setWishing] = useState(false);
  const drafts = useQuery({ queryKey: ['drafts'], queryFn: listDrafts });
  const latestDraft = drafts.data?.[0];
  // 新增想做是另一個面板：換掉這個，關掉時一起回到原本的頁面
  if (wishing) return <WishSheet adding onClose={onClose} />;
  return (
    <Sheet label={t('add.title')} onClose={onClose}>
      {(close) => (
        <>
          <h2 className="m-0 text-card-title font-bold">{t('add.title')}</h2>
          <ListGroup>
            <ListRow
              label={t('add.record')}
              icon="recipes"
              onClick={() => startRecord(navigate, close)}
            />
            {latestDraft && (
              <ListRow
                label={t('add.continueDraft')}
                icon="edit"
                value={latestDraft.title || undefined}
                onClick={() => {
                  close();
                  void navigate(`/record/${latestDraft.id}`);
                }}
              />
            )}
            <ListRow label={t('add.wish')} icon="bulb" onClick={() => setWishing(true)} />
          </ListGroup>
        </>
      )}
    </Sheet>
  );
}
