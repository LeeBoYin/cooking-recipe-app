import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, Navigate, useNavigate, useParams } from 'react-router';
import { getIdentityName } from '../../data/account.ts';
import { useSession } from '../../data/auth.ts';
import { CookError, getVersionHistory, getVersionOwner, listMyDishes, setVersionLabel, type MyDish, type VersionHistoryEntry } from '../../data/cooks.ts';
import { usePhotoUrls } from '../../data/hooks.ts';
import { listPersonDishes } from '../../data/person.ts';
import { t } from '../../i18n/index.ts';
import { Button } from '../../ui/Button.tsx';
import { ListGroup, ListRow } from '../../ui/ListGroup.tsx';
import { Sheet } from '../../ui/Sheet.tsx';
import { FeedSkeleton } from '../../ui/Skeleton.tsx';
import { Tabs } from '../../ui/Tabs.tsx';
import { Tag } from '../../ui/Tag.tsx';
import { InputDialog } from '../../ui/InputDialog.tsx';
import { BottomActionBar } from '../shell/BottomActionBar.tsx';
import { Icon } from '../shell/Icon.tsx';
import { TopBar } from '../shell/SubPage.tsx';
import { dayLabel, dishSummary, findGroupByVersion, oneLiner, pickFeatured } from './model.ts';
import { SeenImg } from '../../ui/SeenImg.tsx';
import { usePrefetchCookOnPress } from '../../data/usePrefetchCookOnPress.ts';

// 「又做了一次」：先進 5a-0；帶著菜名與版本，發紀錄時接在這個版本後面
export function startAgain(navigate: ReturnType<typeof useNavigate>, versionId: string, title: string) {
  void navigate('/record', { state: { versionId, title } });
}

// 整理過的差異標籤（背景整理的結果，03）：時間軸每一筆最多顯示幾個
const MAX_DIFF_LABELS = 4;

// 7 成長紀錄：標星那次的代表照、直的時間軸（新的在上）、底部「又做了一次」。
// 朋友的版本只能看：頂端列「阿美的紅燒肉」，沒有改名字與「又做了一次」
export function HistoryPage() {
  const { versionId = '' } = useParams();
  const navigate = useNavigate();
  const history = useQuery({ queryKey: ['history', versionId], queryFn: () => getVersionHistory(versionId), enabled: versionId !== '' });
  const me = useSession()?.user.id;
  // 從「我的菜」進來時快取裡就知道是自己的，本人的動作不用等查詢才出現
  const cached = useQueryClient().getQueryData<MyDish[]>(['my-dishes']);
  const knownMine = !!cached && !!findGroupByVersion(cached, versionId);
  const owner = useQuery({ queryKey: ['version-owner', versionId], queryFn: () => getVersionOwner(versionId), enabled: versionId !== '' && !knownMine });
  const ownerId = knownMine ? (me ?? null) : (owner.data ?? null);
  // 還不知道是誰的版本時當作自己的資料還沒到，不先放本人的動作
  const mine = !!ownerId && ownerId === me;
  const friendId = ownerId && !mine ? ownerId : null;
  const ownerName = useQuery({ queryKey: ['identity-name', friendId], queryFn: () => getIdentityName(friendId as string), enabled: !!friendId });
  const dishes = useQuery({
    queryKey: friendId ? ['person-dishes', friendId] : ['my-dishes'],
    queryFn: friendId ? () => listPersonDishes(friendId) : listMyDishes,
    enabled: !!ownerId,
  });
  const [renaming, setRenaming] = useState(false);
  const [menu, setMenu] = useState(false);

  const entries = history.data ?? [];
  const paths = entries.flatMap((e) => (e.cover_thumb_path ? [e.cover_thumb_path] : []));
  const featured = pickFeatured(entries);
  if (featured?.cover_feed_path) paths.push(featured.cover_feed_path);
  const urls = usePhotoUrls(paths);

  const group = dishes.data ? findGroupByVersion(dishes.data, versionId) : null;
  const version = group?.versions.find((v) => v.version_id === versionId);
  const dishName = featured?.title ?? group?.last_title ?? '';
  const title = !dishName || !ownerId
    ? ''
    : mine
      ? t('history.title', { name: dishName })
      : ownerName.data
        ? t('cook.title', { name: ownerName.data, dish: dishName })
        : dishName;

  // 最後一筆紀錄刪掉之後這個版本就空了，回到「我的」
  if (mine && history.isSuccess && dishes.isSuccess && entries.length === 0) return <Navigate to="/dishes" replace />;

  return (
    <section className={mine ? 'pb-28' : 'pb-8'}>
      <TopBar
        title={title || undefined}
        srTitle={title}
        right={
          mine ? (
            <button
              type="button"
              aria-label={t('history.more')}
              onClick={() => setMenu(true)}
              className="grid size-11 place-items-center border-0 bg-transparent text-ink"
            >
              <Icon name="more" size={22} />
            </button>
          ) : undefined
        }
      />
      {history.isError ? (
        <p role="alert" className="m-0 text-caption text-error">{t('history.loadError')}</p>
      ) : !history.data ? (
        <FeedSkeleton count={1} />
      ) : entries.length === 0 ? (
        <p className="m-0 text-caption text-ink-muted">{t('history.empty')}</p>
      ) : (
        <div className="flex flex-col gap-4">
          {/* 整道菜的次數，和「每道菜」方格上的一樣；切換版本不會變 */}
          {group && <p className="m-0 text-caption text-ink-muted">{dishSummary(group)}</p>}
          {group && group.versions.length > 1 && (
            <Tabs
              variant="segmented"
              label={t('history.versions')}
              value={versionId}
              onChange={(id) => void navigate(`/history/${id}`, { replace: true })}
              items={group.versions.map((v) => ({ id: v.version_id, label: v.name }))}
            />
          )}
          {featured && <Featured entry={featured} url={featured.cover_feed_path ? urls.data?.[featured.cover_feed_path] : undefined} />}
          <ol className="m-0 flex list-none flex-col p-0">
            {mine && featured && entries.length === 1 && <NextSlot onAdd={() => startAgain(navigate, versionId, featured.title)} />}
            {entries.map((e, i) => (
              <TimelineItem
                key={e.cook_id}
                entry={e}
                last={i === entries.length - 1}
                url={e.cover_thumb_path ? urls.data?.[e.cover_thumb_path] : undefined}
              />
            ))}
          </ol>
        </div>
      )}
      {mine && (
        <BottomActionBar
          primary={<Button disabled={!featured} onClick={() => startAgain(navigate, versionId, featured?.title ?? '')}>{t('history.again')}</Button>}
        />
      )}
      {menu && (
        <Sheet label={t('history.more')} onClose={() => setMenu(false)}>
          {(close) => (
            <ListGroup>
              <ListRow
                icon="edit"
                label={t('history.rename')}
                onClick={() => {
                  close();
                  setRenaming(true);
                }}
              />
            </ListGroup>
          )}
        </Sheet>
      )}
      {renaming && version && <RenameDialog versionId={versionId} initial={version.label ?? ''} onClose={() => setRenaming(false)} />}
    </section>
  );
}

function Featured({ entry, url }: { entry: VersionHistoryEntry; url: string | undefined }) {
  const prefetch = usePrefetchCookOnPress(entry.cook_id);
  return (
    <Link to={`/cook/${entry.cook_id}`} {...prefetch} className="flex flex-col gap-2 text-ink no-underline">
      <span className="relative block aspect-[4/3] overflow-hidden rounded-card bg-surface">
        {url && <SeenImg lazy={false} src={url} alt="" className="size-full object-cover" />}
        {entry.is_starred && (
          <span className="absolute top-2 right-2 grid size-8 place-items-center rounded-full bg-bg/80 text-brand-text">
            <Icon name="star" size={18} className="fill-current" />
          </span>
        )}
      </span>
      {/* 沒有標星時不另寫「最近一次」：最上面那一行已經有日期 */}
      {entry.is_starred && <b className="text-list">{t('history.best', { day: dayLabel(entry.cooked_on) })}</b>}
    </Link>
  );
}

// 自己的版本只有一筆時，時間軸最上面留下一筆的虛位，讓人看得出之後會一筆一筆往上排；「＋」就是「又做了一次」
function NextSlot({ onAdd }: { onAdd: () => void }) {
  return (
    <li className="relative flex gap-3 pb-6">
      <span aria-hidden className="absolute top-3 bottom-0 left-[5px] border-l border-dashed border-line" />
      <span aria-hidden className="relative z-[1] mt-1.5 size-[11px] shrink-0 rounded-full border border-dashed border-ink-muted bg-bg" />
      <button
        type="button"
        aria-label={t('history.again')}
        onClick={onAdd}
        className="grid size-[104px] shrink-0 place-items-center rounded-thumb border border-dashed border-line bg-transparent text-brand"
      >
        <Icon name="plus" size={24} />
      </button>
      <span className="self-center text-caption text-ink-muted">{t('history.next')}</span>
    </li>
  );
}

// 時間軸的一筆：圓點（標星的是 brand）、縮圖、日期、一句話
function TimelineItem({ entry, last, url }: { entry: VersionHistoryEntry; last: boolean; url: string | undefined }) {
  const prefetch = usePrefetchCookOnPress(entry.cook_id);
  return (
    <li className="relative flex gap-3 pb-6">
      {!last && <span aria-hidden className="absolute top-3 bottom-0 left-[5px] w-px bg-divider" />}
      <span aria-hidden className={`relative z-[1] mt-1.5 size-[11px] shrink-0 rounded-full ${entry.is_starred ? 'bg-brand' : 'bg-line'}`} />
      <Link to={`/cook/${entry.cook_id}`} {...prefetch} className="flex min-w-0 flex-1 gap-3 text-ink no-underline">
        <span className="size-[104px] shrink-0 overflow-hidden rounded-thumb bg-surface">
          {url && <SeenImg src={url} alt="" className="size-full object-cover" />}
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-2">
          <span className="flex items-center gap-1 text-caption text-ink-muted">
            {dayLabel(entry.cooked_on)}
            {entry.is_starred && <Icon name="star" size={14} className="fill-current text-brand-text" />}
          </span>
          {entry.subtitle && (
            <span className="flex"><Tag kind="type" className="max-w-full truncate">{entry.subtitle}</Tag></span>
          )}
          <span className="line-clamp-2 text-list">{oneLiner(entry)}</span>
          {entry.diff && entry.diff.labels.length > 0 && (
            <span className="flex flex-wrap gap-1">
              {entry.diff.labels.slice(0, MAX_DIFF_LABELS).map((label, i) => (
                <Tag key={`${i}-${label}`} kind="method">{label}</Tag>
              ))}
            </span>
          )}
        </span>
      </Link>
    </li>
  );
}

// 版本改名：留空就用菜名當名字（另開的版本一定要有名字）
function RenameDialog({ versionId, initial, onClose }: { versionId: string; initial: string; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const queryClient = useQueryClient();

  const save = async (label: string, close: () => void) => {
    setBusy(true);
    setError(null);
    try {
      await setVersionLabel(versionId, label.trim() === '' ? null : label.trim());
      void queryClient.invalidateQueries({ queryKey: ['my-dishes'] });
      close();
    } catch (e) {
      setError(e instanceof CookError && e.code === 'version_label_required' ? t('history.renameRequired') : t('history.renameFailed'));
      setBusy(false);
    }
  };

  return (
    <InputDialog
      title={t('history.renameTitle')}
      label={t('history.renameLabel')}
      initialValue={initial}
      placeholder={t('history.renamePlaceholder')}
      maxLength={20}
      hint={t('history.renameHint')}
      error={error}
      submitLabel={t('history.renameSave')}
      busy={busy}
      allowEmpty
      onChange={() => setError(null)}
      onSubmit={(label, close) => void save(label, close)}
      onClose={onClose}
    />
  );
}
