import { useState } from 'react';
import { usePhotoUrls } from '../../data/hooks.ts';
import { t } from '../../i18n/index.ts';
import { Icon } from '../shell/Icon.tsx';
import { MAX_USES, type UsedItem } from './model.ts';
import { UsedCookRow } from './UsedCookRow.tsx';
import { UsesSheet } from './UsesSheet.tsx';

// 17〈「參考了」與「用了」區塊〉：「用了」獨立一個區塊，在「參考了」下面。每列代表照縮圖、菜名、做的日期（以前挑過的朋友紀錄加名字）、右邊 ✕；
// 最後一列「＋ 用了我做的…」（滿 5 個時隱藏）。下面一行說明用了不算參考。
export function UsesBlock({
  uses,
  onChange,
  selfId,
  cookedOn,
}: {
  uses: UsedItem[];
  onChange: (next: UsedItem[]) => void;
  // 這一筆自己的 ID 與做的日期：挑「用了」時不列自己、不列比這一筆晚做的
  selfId: string;
  cookedOn: string;
}) {
  const [picking, setPicking] = useState(false);
  const urls = usePhotoUrls(uses.flatMap((u) => (u.thumbPath && !u.deleted ? [u.thumbPath] : [])));
  return (
    <div>
      <h2 className="m-0 mb-1 text-caption font-normal text-ink-muted">{t('record.uses.heading')}</h2>
      <div className="shrink-0 overflow-hidden rounded-card bg-surface [&>*+*]:border-t [&>*+*]:border-solid [&>*+*]:border-divider">
        {uses.map((u) => (
          <div key={u.key} className="flex items-center gap-2 p-2">
            <div className="min-w-0 flex-1">
              <UsedCookRow item={u} url={u.thumbPath ? urls.data?.[u.thumbPath] : undefined} />
            </div>
            <button
              type="button"
              aria-label={t('record.sources.remove')}
              onClick={() => onChange(uses.filter((x) => x.key !== u.key))}
              className="flex size-11 shrink-0 items-center justify-center border-0 bg-transparent text-ink-muted"
            >
              <Icon name="close" size={20} />
            </button>
          </div>
        ))}
        {uses.length < MAX_USES && (
          <button
            type="button"
            onClick={() => setPicking(true)}
            className="flex min-h-12 w-full items-center gap-2 border-0 bg-transparent px-3 text-left font-[inherit] text-list text-ink-muted"
          >
            <Icon name="plus" size={20} />
            {t('record.sources.addUses')}
          </button>
        )}
      </div>
      {picking && (
        <UsesSheet
          selfId={selfId}
          cookedOn={cookedOn}
          selected={uses}
          onPick={(item) => onChange([...uses, item])}
          onClose={() => setPicking(false)}
        />
      )}
      <p className="m-0 mt-1 text-small text-ink-muted">{t('record.uses.note')}</p>
    </div>
  );
}
