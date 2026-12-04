import { useState } from 'react';
import { newId } from '@zhusha/core';
import type { MyDish } from '../../data/cooks.ts';
import { t } from '../../i18n/index.ts';
import { Button } from '../../ui/Button.tsx';
import { ListGroup, ListRow } from '../../ui/ListGroup.tsx';
import { Sheet } from '../../ui/Sheet.tsx';
import { TextField } from '../../ui/TextField.tsx';
import type { VersionSheetPick } from './model.ts';

// 這道菜已經有紀錄時：選這次接在哪個版本，或另開一個版本（另開的要取名字）
export function VersionSheet({
  group,
  value,
  onPick,
  onNotThis,
  onClose,
}: {
  group: MyDish;
  value: string | null;
  onPick: (pick: VersionSheetPick) => void;
  // 只有按「是」接上的才有：回到新的菜，也記成「不是」
  onNotThis?: () => void;
  onClose: () => void;
}) {
  const [branching, setBranching] = useState(false);
  const [label, setLabel] = useState('');
  const base = group.versions.find((v) => !v.branched)?.version_id ?? group.versions[0]?.version_id ?? '';

  return (
    <Sheet label={t('record.version.title')} onClose={onClose}>
      {(close) => (
        <div className="flex flex-col gap-3">
          <h2 className="m-0 text-card-title font-bold">{t('record.version.title')}</h2>
          <ListGroup>
            {group.versions.map((v) => (
              <ListRow key={v.version_id} label={v.name} onClick={() => { onPick({ kind: 'existing', id: v.version_id }); close(); }}>
                {value === v.version_id && <span aria-hidden className="text-brand-text">✓</span>}
              </ListRow>
            ))}
            <ListRow label={t('record.version.branch')} icon="plus" onClick={() => setBranching(true)} />
            {onNotThis && <ListRow label={t('record.dish.notThis')} onClick={() => { onNotThis(); close(); }} />}
          </ListGroup>
          {branching && (
            <form
              className="flex flex-col gap-3"
              onSubmit={(e) => {
                e.preventDefault();
                if (!label.trim()) return;
                // 每次都用新的 ID：改名字時，原本空的新版本會被丟掉
                onPick({ kind: 'branch', id: newId(), label: label.trim(), from: base });
                close();
              }}
            >
              <TextField autoFocus label={t('record.version.branchLabel')} placeholder={t('record.version.branchPlaceholder')} maxLength={20} value={label} onChange={(e) => setLabel(e.target.value)} />
              <Button type="submit" disabled={!label.trim()}>{t('record.version.confirm')}</Button>
            </form>
          )}
        </div>
      )}
    </Sheet>
  );
}
