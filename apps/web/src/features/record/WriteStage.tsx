import { useEffect, useId, useState, type ReactNode } from 'react';
import type { MyDish, PhotoRatio, Visibility } from '../../data/cooks.ts';
import { useTextLimit } from '../../data/hooks.ts';
import type { Ancestor } from '../../data/links.ts';
import { t } from '../../i18n/index.ts';
import { ConfirmDialog } from '../../ui/ConfirmDialog.tsx';
import { Button } from '../../ui/Button.tsx';
import { ListGroup, ListRow } from '../../ui/ListGroup.tsx';
import { IconButton } from '../../ui/IconButton.tsx';
import { Icon } from '../shell/Icon.tsx';
import { MultilineInput } from '../../ui/MultilineInput.tsx';
import { Sheet } from '../../ui/Sheet.tsx';
import { Spinner } from '../../ui/Spinner.tsx';
import { BottomActionBar } from '../shell/BottomActionBar.tsx';
import { TitleBlock } from './TitleBlock.tsx';
import { TopBar } from '../shell/SubPage.tsx';
import type { FriendCook } from '../../data/cooks.ts';
import type { WishWithAncestor } from '../../data/wishes.ts';
import { todayLocal, type UsedItem } from '../uses/model.ts';
import { UsesBlock } from '../uses/UsesBlock.tsx';
import { EditedImg, hasPhotoEdit } from './EditedImg.tsx';
import { DateRow } from './DateRow.tsx';
import { DishCard } from './DishCard.tsx';
import type { DishLink } from './model.ts';
import { SourcesBlock } from './SourcesBlock.tsx';
import { ThumbStatus } from './PhotoStatusMark.tsx';
import type { PhotoItem, PhotoStatus } from './usePhotos.ts';

export type SaveStatus = 'saving' | 'saved' | 'failed' | 'idle';

// 5b 寫內容（17 第四節）
export function WriteStage(props: {
  photos: PhotoItem[];
  // 整篇照片的比例；編輯過的照片小圖畫出編輯後的樣子（方格，從裁好的樣子置中取）
  ratio: PhotoRatio | null;
  statusOf: (item: PhotoItem) => PhotoStatus;
  title: string;
  onTitle: (v: string) => void;
  subtitle: string;
  onSubtitle: (v: string) => void;
  body: string;
  onBody: (v: string) => void;
  sources: Ancestor[];
  onSources: (v: Ancestor[]) => void;
  uses: UsedItem[];
  onUses: (v: UsedItem[]) => void;
  wishId: string | null;
  onPickWish: (wish: WishWithAncestor) => void;
  onWishRemove: () => void;
  continueCookId: string | null;
  onPickContinue: (cook: FriendCook) => void;
  onContinueRemove: () => void;
  cookId: string;
  cookedOn: string;
  onCookedOn: (ymd: string) => void;
  visibility: Visibility;
  onVisibility: () => void;
  // 請朋友來看那一列右邊的字；null 是不顯示（只有自己看）
  lookValue: string | null;
  onLook: () => void;
  // 菜名下面的「同一道菜」卡片
  myDishes: readonly MyDish[];
  dishLink: DishLink;
  versionName: string | null;
  onVersion: () => void;
  onDishYes: (dish: MyDish) => void;
  onDishNo: (dish: MyDish) => void;
  onPickDish: (dish: MyDish) => void;
  onChooseMine: () => void;
  saveStatus: SaveStatus;
  // 右上「選項」選單：存草稿並離開（有東西可以存才能按）、刪除這篇
  canSaveDraft: boolean;
  savingDraft: boolean;
  onSaveDraft: () => void;
  // 回傳 true 時收起確認框（別台裝置動過這份草稿，改由那邊的說明接手）
  onDelete: () => Promise<boolean>;
  busy: boolean;
  canPublish: boolean;
  // 已經按了發佈：欄位與照片鎖住；超過 2 秒才有的進度（按鈕上方）
  publishing: boolean;
  progress: ReactNode;
  onPublish: () => void;
  onEditPhotos: (photoId?: string) => void;
  onBack: () => void;
}) {
  const bodyMax = useTextLimit('body');
  const bodyId = useId();
  const [menu, setMenu] = useState<'more' | 'delete' | null>(null);
  // 發佈開始時，已經打開的選單收起來，免得蓋在進度上面
  useEffect(() => {
    if (props.publishing) setMenu(null);
  }, [props.publishing]);

  return (
    <section className="pb-28">
      <TopBar
        title={t('record.write.title')}
        onBack={props.onBack}
        right={
          <div className="flex items-center">
            <span role="status" className={`text-small ${props.saveStatus === 'failed' ? 'text-error' : 'text-ink-muted'}`}>
              {props.savingDraft || props.saveStatus === 'saving'
                ? t('record.write.saving')
                : props.saveStatus === 'saved'
                  ? t('record.write.savedState')
                  : props.saveStatus === 'failed'
                    ? t('record.write.saveFailed')
                    : ''}
            </span>
            <IconButton icon="more" label={t('record.write.more')} disabled={props.publishing} onClick={() => setMenu('more')} />
          </div>
        }
      />

      {menu === 'more' && (
        <Sheet label={t('record.write.more')} onClose={() => setMenu(null)}>
          {(close) => (
            <ListGroup>
              <ListRow
                label={t('record.write.saveDraft')}
                icon="edit"
                onClick={() => {
                  if (!props.canSaveDraft || props.savingDraft) return;
                  close();
                  props.onSaveDraft();
                }}
              />
              <ListRow label={t('record.write.delete')} icon="trash" danger onClick={() => setMenu('delete')} />
            </ListGroup>
          )}
        </Sheet>
      )}
      {menu === 'delete' && (
        <ConfirmDialog
          title={t('record.write.deleteTitle')}
          body={t('record.write.deleteWarn')}
          cancelLabel={t('record.write.deleteCancel')}
          confirmLabel={t('record.write.deleteConfirm')}
          busy={props.busy}
          onConfirm={(close) => void props.onDelete().then((stale) => stale && close())}
          onClose={() => setMenu(null)}
        />
      )}

      {/* 發佈中：照片與欄位都不能改（17 第五節〈發佈與儲存的等待〉） */}
      <div inert={props.publishing}>
      {/* 全部照片橫向捲動；點一張或最後一格「編輯」回到整理照片（17 畫面 5b） */}
      <div className="-mx-4 mb-4 flex gap-2 overflow-x-auto px-4 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {props.photos.map((p, i) => (
          <button
            key={p.id}
            type="button"
            onClick={() => props.onEditPhotos(p.id)}
            aria-label={t('record.write.editPhoto', { index: i + 1 })}
            className="relative size-[84px] shrink-0 overflow-hidden rounded-thumb border-0 bg-surface p-0"
          >
            {props.ratio && p.width > 0 && hasPhotoEdit(p.edit) ? (
              <EditedImg id={p.id} src={p.src} width={p.width} height={p.height} ratio={props.ratio} edit={p.edit} viewAspect={1} maxEdge={256} />
            ) : (
              <img src={p.src} alt="" className="size-full object-cover" />
            )}
            <ThumbStatus status={props.statusOf(p)} />
          </button>
        ))}
        <button
          type="button"
          onClick={() => props.onEditPhotos()}
          className="flex size-[84px] shrink-0 flex-col items-center justify-center gap-1 rounded-thumb border-0 bg-surface-2 text-caption font-bold text-ink"
        >
          <Icon name="edit" size={20} />
          {t('record.write.edit')}
        </button>
      </div>

      <div className="flex flex-col gap-4">
        {/* 菜名與副標題合成一塊：上下兩行、中間一條 divider，不放標籤（17 第四節 5b） */}
        <TitleBlock
          title={props.title}
          onTitle={props.onTitle}
          subtitle={props.subtitle}
          onSubtitle={props.onSubtitle}
          myDishes={props.myDishes}
          onPickDish={props.onPickDish}
          onChooseMine={props.onChooseMine}
        />

        <DishCard link={props.dishLink} versionName={props.versionName} onOpen={props.onVersion} onYes={props.onDishYes} onNo={props.onDishNo} />

        <MultilineInput
          cardRadius
          id={bodyId}
          label={t('record.write.body')}
          value={props.body}
          onChange={props.onBody}
          maxLength={bodyMax}
          placeholder={t('record.write.bodyPlaceholder')}
        />

        <SourcesBlock
          sources={props.sources}
          onChange={props.onSources}
          wishId={props.wishId}
          onPickWish={props.onPickWish}
          onWishRemove={props.onWishRemove}
          continueCookId={props.continueCookId}
          onPickContinue={props.onPickContinue}
          onContinueRemove={props.onContinueRemove}
        />

        <UsesBlock uses={props.uses} onChange={props.onUses} selfId={props.cookId} cookedOn={props.cookedOn} />

        <ListGroup>
          <DateRow value={props.cookedOn} max={todayLocal()} onChange={props.onCookedOn} />
          <ListRow chevron
            label={t('record.write.visibility')}
            icon={props.visibility === 'friends' ? 'people' : 'lock'}
            value={t(`record.write.visibility.${props.visibility}`)}
            onClick={props.onVisibility}
          />
          {props.lookValue !== null && (
            <ListRow chevron label={t('record.look.row')} icon="megaphone" value={props.lookValue} onClick={props.onLook} />
          )}
        </ListGroup>
      </div>
      </div>

      <BottomActionBar
        above={props.progress}
        primary={
          <Button disabled={!props.canPublish || props.publishing} aria-busy={props.publishing} onClick={props.onPublish}>
            {props.publishing ? (
              <>
                <Spinner className="size-5 border-2" />
                {t('record.write.publishing')}
              </>
            ) : (
              t('record.write.publish')
            )}
          </Button>
        }
      />
    </section>
  );
}
