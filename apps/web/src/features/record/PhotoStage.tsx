import type { PhotoRatio } from '../../data/cooks.ts';
import { t } from '../../i18n/index.ts';
import { Button } from '../../ui/Button.tsx';
import { BottomActionBar } from '../shell/BottomActionBar.tsx';
import { TopBar } from '../shell/SubPage.tsx';
import { FirstStepMenu, type FirstStepMenuProps } from './FirstStepMenu.tsx';
import { PhotoEditor, type PhotoEditorProps } from './PhotoEditor.tsx';
import type { PhotoItem, PhotoStatus } from './usePhotos.ts';

// 5a 整理照片：頂端列＋整理照片的主體（PhotoEditor）＋底部「下一步」（從寫內容點進來的是「完成」）
export function PhotoStage({
  items,
  startId,
  statusOf,
  onAdd,
  onRemove,
  onMove,
  onRetry,
  ratio,
  onRatio,
  onEdits,
  openLarge,
  onBack,
  onNext,
  nextLabel,
  menu,
}: {
  items: PhotoItem[];
  startId: string | null;
  statusOf: (item: PhotoItem) => PhotoStatus;
  onAdd: (files: File[]) => void;
  onRemove: (id: string) => void;
  onMove: (from: number, to: number) => void;
  onRetry: () => void;
  ratio: PhotoRatio | null;
  onRatio: (ratio: PhotoRatio) => void;
  onEdits: PhotoEditorProps['onEdits'];
  openLarge: PhotoEditorProps['openLarge'];
  onBack: () => void;
  onNext: () => void;
  nextLabel: string;
  menu: FirstStepMenuProps;
}) {
  return (
    <section className="pb-24">
      <TopBar className="" title={t('record.photos.title')} onBack={onBack} right={<FirstStepMenu {...menu} />} />
      <PhotoEditor items={items} startId={startId} statusOf={statusOf} onAdd={onAdd} onRemove={onRemove} onMove={onMove} onRetry={onRetry} ratio={ratio} onRatio={onRatio} onEdits={onEdits} openLarge={openLarge} />
      <BottomActionBar
        primary={<Button disabled={items.length === 0} onClick={onNext}>{nextLabel}</Button>}
      />
    </section>
  );
}
