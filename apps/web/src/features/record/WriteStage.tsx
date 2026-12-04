import { useEffect, useId, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { MyDish, Visibility } from '../../data/cooks.ts';
import { suggestDishNames } from '../../data/dishes.ts';
import { useTextLimit } from '../../data/hooks.ts';
import type { Ancestor } from '../../data/links.ts';
import { t } from '../../i18n/index.ts';
import { Button } from '../../ui/Button.tsx';
import { ListGroup, ListRow } from '../../ui/ListGroup.tsx';
import { IconButton } from '../../ui/IconButton.tsx';
import { MultilineInput } from '../../ui/MultilineInput.tsx';
import { Sheet } from '../../ui/Sheet.tsx';
import { BottomActionBar } from '../shell/BottomActionBar.tsx';
import { Icon } from '../shell/Icon.tsx';
import { TopBar } from '../shell/SubPage.tsx';
import { useToast } from '../shell/Toast.tsx';
import type { FriendCook } from '../../data/cooks.ts';
import type { WishWithAncestor } from '../../data/wishes.ts';
import { todayLocal, type UsedItem } from '../uses/model.ts';
import { UsesBlock } from '../uses/UsesBlock.tsx';
import { DateRow } from './DateRow.tsx';
import { SourcesBlock } from './SourcesBlock.tsx';
import type { PhotoItem } from './usePhotos.ts';

export type SaveStatus = 'saving' | 'saved' | 'failed' | 'idle';

const THUMB_ROW_MAX = 3;

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const id = window.setTimeout(() => setV(value), ms);
    return () => window.clearTimeout(id);
  }, [value, ms]);
  return v;
}

// 5b 寫內容（17 第四節）
export function WriteStage(props: {
  photos: PhotoItem[];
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
  versionGroup: MyDish | null;
  versionName: string | null;
  onVersion: () => void;
  saveStatus: SaveStatus;
  // 右上「⋯」選單：存草稿並離開（有東西可以存才能按）、刪除這篇
  canSaveDraft: boolean;
  savingDraft: boolean;
  onSaveDraft: () => void;
  onDelete: () => Promise<void>;
  busy: boolean;
  canPublish: boolean;
  waitingUpload: boolean;
  publishing: boolean;
  onPublish: () => void;
  onEditPhotos: () => void;
  onBack: () => void;
}) {
  const toast = useToast();
  const bodyMax = useTextLimit('body');
  const titleId = useId();
  const subtitleId = useId();
  const bodyId = useId();
  const bodyBox = useRef<HTMLDivElement>(null);
  const [focused, setFocused] = useState(false);
  const [menu, setMenu] = useState<'more' | 'delete' | null>(null);
  const debounced = useDebounced(props.title.trim(), 250);
  const suggestions = useQuery({
    queryKey: ['dish-suggest', debounced],
    queryFn: () => suggestDishNames(debounced),
    enabled: debounced !== '',
    staleTime: 5 * 60 * 1000,
  });
  const list = (suggestions.data ?? []).filter((n) => n !== props.title.trim());
  const shown = props.photos.length > THUMB_ROW_MAX ? props.photos.slice(0, THUMB_ROW_MAX - 1) : props.photos;
  const more = props.photos.length - shown.length;

  // 用說的：開鍵盤，用鍵盤上的聽寫（原話照留，也不會被改寫）
  const dictate = () => {
    bodyBox.current?.querySelector('textarea')?.focus();
    toast(t('record.write.micHint'));
  };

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
            <IconButton icon="more" label={t('record.write.more')} onClick={() => setMenu('more')} />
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
        <Sheet label={t('record.write.deleteTitle')} onClose={() => setMenu(null)} locked={props.busy}>
          {(close) => (
            <div className="flex flex-col gap-3">
              <h2 className="m-0 text-card-title font-bold">{t('record.write.deleteTitle')}</h2>
              <p className="m-0 text-body text-ink-muted">{t('record.write.deleteWarn')}</p>
              <Button variant="secondary" className="!text-error" disabled={props.busy} onClick={() => void props.onDelete()}>
                {t('record.write.deleteConfirm')}
              </Button>
              <Button variant="text" disabled={props.busy} onClick={close}>{t('record.write.deleteCancel')}</Button>
            </div>
          )}
        </Sheet>
      )}

      <button
        type="button"
        onClick={props.onEditPhotos}
        aria-label={t('record.write.edit')}
        className="mb-4 flex gap-2 border-0 bg-transparent p-0"
      >
        {shown.map((p) => (
          <img key={p.id} src={p.src} alt="" className="size-[84px] rounded-thumb bg-surface object-cover" />
        ))}
        {more > 0 && (
          <span className="flex size-[84px] items-center justify-center rounded-thumb bg-surface-2 text-caption font-bold text-ink">
            {t('record.write.editMore', { count: more })}
          </span>
        )}
      </button>

      <div className="flex flex-col gap-4">
        {/* 菜名與副標題合成一塊：上下兩行、中間一條 divider，不放標籤（17 第四節 5b） */}
        <div className="relative">
          <div className="overflow-hidden rounded-card border border-solid border-line bg-surface">
            <input
              id={titleId}
              aria-label={t('record.write.dishName')}
              className="block h-12 w-full border-0 bg-transparent px-3 font-[inherit] text-card-title font-bold text-ink placeholder:font-normal placeholder:text-ink-muted"
              value={props.title}
              maxLength={60}
              placeholder={t('record.write.dishNamePlaceholder')}
              autoComplete="off"
              enterKeyHint="next"
              onChange={(e) => props.onTitle(e.target.value)}
              onFocus={() => setFocused(true)}
              onBlur={() => setFocused(false)}
            />
            <div className="border-t border-solid border-divider" />
            <input
              id={subtitleId}
              aria-label={t('record.write.subtitle')}
              className="block h-11 w-full border-0 bg-transparent px-3 font-[inherit] text-body text-ink placeholder:text-ink-muted"
              value={props.subtitle}
              maxLength={40}
              placeholder={t('record.write.subtitlePlaceholder')}
              autoComplete="off"
              enterKeyHint="next"
              onChange={(e) => props.onSubtitle(e.target.value.replace(/[\r\n]+/g, ' '))}
            />
          </div>
          {focused && list.length > 0 && (
            <ul className="absolute inset-x-0 top-full z-10 m-0 mt-1 list-none overflow-hidden rounded-card border border-solid border-line bg-surface p-0 shadow-lg">
              {list.map((name) => (
                <li key={name} className="[&+&]:border-t [&+&]:border-solid [&+&]:border-divider">
                  <button
                    type="button"
                    // 先於輸入框失焦，點的才算數
                    onPointerDown={(e) => { e.preventDefault(); props.onTitle(name); }}
                    className="min-h-11 w-full border-0 bg-transparent px-3 text-left font-[inherit] text-list text-ink"
                  >
                    {name}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div ref={bodyBox}>
          <MultilineInput
            id={bodyId}
            label={t('record.write.body')}
            value={props.body}
            onChange={props.onBody}
            maxLength={bodyMax}
            placeholder={t('record.write.bodyPlaceholder')}
            corner={
              <button
                type="button"
                aria-label={t('record.write.mic')}
                onClick={dictate}
                className="absolute right-1 bottom-1 flex size-11 items-center justify-center rounded-full border-0 bg-transparent text-ink-muted"
              >
                <Icon name="mic" size={22} />
              </button>
            }
          />
        </div>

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
          {props.versionGroup && props.versionName && (
            <ListRow label={t('record.write.version')} icon="book" value={props.versionName} onClick={props.onVersion} />
          )}
          <ListRow
            label={t('record.write.visibility')}
            icon={props.visibility === 'friends' ? 'people' : 'lock'}
            value={t(`record.write.visibility.${props.visibility}`)}
            onClick={props.onVisibility}
          />
        </ListGroup>
      </div>

      <BottomActionBar
        primary={
          <Button disabled={!props.canPublish || props.publishing} onClick={props.onPublish}>
            {props.publishing ? t('common.loading') : t('record.write.publish')}
          </Button>
        }
      />
      {props.waitingUpload && <p className="m-0 mt-3 text-center text-small text-ink-muted">{t('record.photos.waiting')}</p>}
    </section>
  );
}
