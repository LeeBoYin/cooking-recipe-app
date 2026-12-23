import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router';
import { CookError, discardDraft, getDraftExpiry, listDraftCoverFrames, listDraftCovers, listDrafts, type Cook, type PhotoRatio } from '../../data/cooks.ts';
import { usePhotoUrls } from '../../data/hooks.ts';
import { t } from '../../i18n/index.ts';
import { ConfirmDialog } from '../../ui/ConfirmDialog.tsx';
import { ListGroup, ListRow } from '../../ui/ListGroup.tsx';
import { Sheet } from '../../ui/Sheet.tsx';
import { RowsSkeleton } from '../../ui/Skeleton.tsx';
import { EmptyState } from '../shell/EmptyState.tsx';
import { Icon } from '../shell/Icon.tsx';
import { DraftIllustration } from '../shell/illustrations/index.tsx';
import { SubPage } from '../shell/SubPage.tsx';
import { useToast } from '../shell/Toast.tsx';
import { dayLabelFromTimestamp, draftExpiryDay } from './model.ts';
import { SeenImg } from '../../ui/SeenImg.tsx';
import { parseEdit } from '../../photos/photoEdit.ts';
import { EditedImg, hasPhotoEdit } from '../record/EditedImg.tsx';

// 5d 草稿列表：代表照縮圖、菜名（沒寫顯示「還沒取名」）、最後編輯的日期；點一筆繼續寫；
// 每列右邊的「選項」開底部面板，裡面有「丟棄草稿」，丟棄前再確認一次（17 畫面 5d）
export function DraftsPage() {
  const navigate = useNavigate();
  const drafts = useQuery({ queryKey: ['drafts'], queryFn: listDrafts });
  // 期限讀不到時清單照常顯示，只是不寫規則
  const expiry = useQuery({ queryKey: ['draft-expiry'], queryFn: getDraftExpiry });
  const ids = (drafts.data ?? []).map((d) => d.id);
  const covers = useQuery({ queryKey: ['draft-covers', ...ids], queryFn: () => listDraftCovers(ids), enabled: ids.length > 0 });
  // 編輯過的照片（裁切的位置、調色）畫出編輯後的樣子
  const frames = useQuery({ queryKey: ['draft-cover-frames', ...ids], queryFn: () => listDraftCoverFrames(ids), enabled: ids.length > 0, gcTime: 0 });
  const waitingEdits = ids.length > 0 && frames.isPending && !frames.isError && !frames.data;
  const urls = usePhotoUrls(Object.values(covers.data ?? {}));
  const [target, setTarget] = useState<Cook | null>(null);

  return (
    <SubPage title={t('drafts.title')}>
      {drafts.isError ? (
        <p role="alert" className="m-0 text-caption text-error">{t('drafts.loadError')}</p>
      ) : !drafts.data || expiry.isPending ? (
        <RowsSkeleton thumb />
      ) : drafts.data.length === 0 ? (
        <EmptyState illustration={<DraftIllustration />} body={t('drafts.empty')} compact />
      ) : (
        <>
          {expiry.data && <p className="m-0 mb-2 px-1 text-small text-ink-muted">{t('drafts.expiryRule', { days: expiry.data.retentionDays })}</p>}
          <ListGroup>
            {drafts.data.map((d) => {
              const path = covers.data?.[d.id];
              const url = path ? urls.data?.[path] : undefined;
              const name = d.title.trim() || t('drafts.untitled');
              const frame = frames.data?.[d.id];
              const edit = parseEdit(frame?.edit);
              const cropped = !!frame && !!d.photo_ratio && hasPhotoEdit(edit);
              const expiresOn = expiry.data ? draftExpiryDay(d.updated_at, expiry.data) : null;
              return (
                <div key={d.id} className="flex items-center">
                  <button
                    type="button"
                    data-press="fill"
                    onClick={() => void navigate(`/record/${d.id}`)}
                    className="flex min-h-[72px] min-w-0 flex-1 items-center gap-3 border-0 bg-transparent px-3 py-2 text-left font-[inherit] text-ink"
                  >
                    <span className="relative size-14 shrink-0 overflow-hidden rounded-thumb bg-surface-2">
                      {/* 編輯的內容還沒讀回來時先留底色，不先閃一下編輯前的樣子 */}
                      {url && !waitingEdits && (frame && cropped ? (
                        <EditedImg id={frame.id} src={url} width={frame.width} height={frame.height} ratio={d.photo_ratio as PhotoRatio} edit={edit} viewAspect={1} maxEdge={200} />
                      ) : (
                        <SeenImg src={url} alt="" className="size-full object-cover" />
                      ))}
                    </span>
                    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <b className="truncate text-list">{name}</b>
                      <span className="text-small text-ink-muted">
                        {t('drafts.edited', { day: dayLabelFromTimestamp(d.updated_at) })}
                        {/* 放不下時整句換到下一行，不從中間斷開 */}
                      {expiresOn && <>・<span className="inline-block">{t('drafts.expiresAfter', { day: expiresOn })}</span></>}
                      </span>
                    </span>
                  </button>
                  <button
                    type="button"
                    aria-label={t('drafts.more')}
                    onClick={() => setTarget(d)}
                    className="grid size-12 shrink-0 place-items-center border-0 bg-transparent text-ink"
                  >
                    <Icon name="more" size={22} />
                  </button>
                </div>
              );
            })}
          </ListGroup>
        </>
      )}
      {target && <DiscardSheet draft={target} onClose={() => setTarget(null)} />}
    </SubPage>
  );
}

// 底部面板：先只有「丟棄草稿」一列；點了換成確認（丟了不能復原）
function DiscardSheet({ draft, onClose }: { draft: Cook; onClose: () => void }) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const queryClient = useQueryClient();
  const name = draft.title.trim() || t('drafts.untitled');

  const discard = async (close: () => void) => {
    setBusy(true);
    try {
      // 清單可能是舊的：別台裝置發佈或改過的不能刪
      await discardDraft(draft.id, draft.updated_at);
      void queryClient.invalidateQueries({ queryKey: ['drafts'] });
      close();
      toast(t('drafts.discarded'));
    } catch (e) {
      const code = e instanceof CookError ? e.code : 'unknown';
      if (code === 'cook_not_draft' || code === 'cook_conflict' || code === 'cook_not_found') {
        void queryClient.invalidateQueries({ queryKey: ['drafts'] });
        close();
        toast(t(code === 'cook_not_draft' ? 'record.stale.published.title' : code === 'cook_conflict' ? 'drafts.changed' : 'drafts.discarded'));
        return;
      }
      toast(t('drafts.discardFailed'));
      setBusy(false);
    }
  };

  if (confirming) {
    return (
      <ConfirmDialog
        title={t('drafts.discardTitle')}
        body={t('drafts.discardWarn')}
        cancelLabel={t('common.cancel')}
        confirmLabel={t('drafts.discardConfirm')}
        busy={busy}
        onConfirm={(close) => void discard(close)}
        onClose={onClose}
      />
    );
  }
  return (
    <Sheet label={name} onClose={onClose}>
      <div className="flex flex-col gap-3">
        <h2 className="m-0 truncate text-card-title font-bold">{name}</h2>
        <ListGroup>
          <ListRow danger icon="trash" label={t('drafts.discard')} onClick={() => setConfirming(true)} />
        </ListGroup>
      </div>
    </Sheet>
  );
}
