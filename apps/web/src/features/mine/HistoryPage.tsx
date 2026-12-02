import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { newId } from '@zhusha/core';
import { Link, Navigate, useNavigate, useParams } from 'react-router';
import { CookError, getVersionHistory, listMyDishes, setVersionLabel, type VersionHistoryEntry } from '../../data/cooks.ts';
import { usePhotoUrls } from '../../data/hooks.ts';
import { t } from '../../i18n/index.ts';
import { Button } from '../../ui/Button.tsx';
import { ListGroup, ListRow } from '../../ui/ListGroup.tsx';
import { Sheet } from '../../ui/Sheet.tsx';
import { Tabs } from '../../ui/Tabs.tsx';
import { Tag } from '../../ui/Tag.tsx';
import { TextField } from '../../ui/TextField.tsx';
import { openPhotoPicker, setPickedFiles } from '../record/pickPhotos.ts';
import { BottomActionBar } from '../shell/BottomActionBar.tsx';
import { Icon } from '../shell/Icon.tsx';
import { TopBar } from '../shell/SubPage.tsx';
import { dayLabel, findGroupByVersion, oneLiner, pickFeatured } from './model.ts';

// 「又做了一次」：開系統的照片選擇器，接到發紀錄；帶著菜名與版本，發紀錄時接在這個版本後面。
// 要在點擊的事件裡同步開選擇器，iPhone 才肯開
export function startAgain(navigate: ReturnType<typeof useNavigate>, versionId: string, title: string) {
  const state = { versionId, title };
  openPhotoPicker(
    (files) => {
      setPickedFiles(files);
      void navigate(`/record/${newId()}`, { state });
    },
    () => void navigate('/record', { state }),
  );
}

// 整理過的差異標籤（背景整理的結果，03）：時間軸每一筆最多顯示幾個
const MAX_DIFF_LABELS = 4;

// 7 成長紀錄：標星那次的代表照、直的時間軸（新的在上）、底部「又做了一次」
export function HistoryPage() {
  const { versionId = '' } = useParams();
  const navigate = useNavigate();
  const history = useQuery({ queryKey: ['history', versionId], queryFn: () => getVersionHistory(versionId), enabled: versionId !== '' });
  const dishes = useQuery({ queryKey: ['my-dishes'], queryFn: listMyDishes });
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

  // 最後一筆紀錄刪掉之後這個版本就空了，回到「我的」
  if (history.isSuccess && dishes.isSuccess && entries.length === 0) return <Navigate to="/dishes" replace />;

  return (
    <section className="pb-28">
      <TopBar
        title={dishName ? t('history.title', { name: dishName }) : undefined}
        srTitle={t('history.title', { name: dishName })}
        right={
          <button
            type="button"
            aria-label={t('history.more')}
            onClick={() => setMenu(true)}
            className="grid size-11 place-items-center border-0 bg-transparent text-ink"
          >
            <Icon name="more" size={22} />
          </button>
        }
      />
      {history.isError ? (
        <p role="alert" className="m-0 text-caption text-error">{t('history.loadError')}</p>
      ) : !history.data ? (
        <p className="m-0 text-caption text-ink-muted">{t('common.loading')}</p>
      ) : (
        <div className="flex flex-col gap-4">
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
      <BottomActionBar
        primary={<Button disabled={!featured} onClick={() => startAgain(navigate, versionId, featured?.title ?? '')}>{t('history.again')}</Button>}
      />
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
      {renaming && version && <RenameSheet versionId={versionId} initial={version.label ?? ''} onClose={() => setRenaming(false)} />}
    </section>
  );
}

function Featured({ entry, url }: { entry: VersionHistoryEntry; url: string | undefined }) {
  return (
    <Link to={`/cook/${entry.cook_id}`} className="flex flex-col gap-2 text-ink no-underline">
      <span className="relative block aspect-[4/3] overflow-hidden rounded-card bg-surface">
        {url && <img src={url} alt="" className="size-full object-cover" />}
        {entry.is_starred && (
          <span className="absolute top-2 right-2 grid size-8 place-items-center rounded-full bg-bg/80 text-brand-text">
            <Icon name="star" size={18} className="fill-current" />
          </span>
        )}
      </span>
      <b className="text-list">
        {entry.is_starred
          ? t('history.best', { day: dayLabel(entry.cooked_on) })
          : t('history.latest', { day: dayLabel(entry.cooked_on) })}
      </b>
    </Link>
  );
}

// 時間軸的一筆：圓點（標星的是 brand）、縮圖、日期、一句話
function TimelineItem({ entry, last, url }: { entry: VersionHistoryEntry; last: boolean; url: string | undefined }) {
  return (
    <li className="relative flex gap-3 pb-4">
      {!last && <span aria-hidden className="absolute top-3 bottom-0 left-[5px] w-px bg-divider" />}
      <span aria-hidden className={`relative z-[1] mt-1.5 size-[11px] shrink-0 rounded-full ${entry.is_starred ? 'bg-brand' : 'bg-line'}`} />
      <Link to={`/cook/${entry.cook_id}`} className="flex min-w-0 flex-1 gap-3 text-ink no-underline">
        <span className="size-[72px] shrink-0 overflow-hidden rounded-thumb bg-surface">
          {url && <img src={url} alt="" loading="lazy" className="size-full object-cover" />}
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex items-center gap-1 text-caption text-ink-muted">
            {dayLabel(entry.cooked_on)}
            {entry.is_starred && <Icon name="star" size={14} className="fill-current text-brand-text" />}
          </span>
          {entry.occasion && (
            <span className="flex"><Tag kind="type" className="max-w-full truncate">{entry.occasion}</Tag></span>
          )}
          <span className="line-clamp-2 text-list">{oneLiner(entry)}</span>
          {entry.diff && entry.diff.labels.length > 0 && (
            <span className="mt-0.5 flex flex-wrap gap-1">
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
function RenameSheet({ versionId, initial, onClose }: { versionId: string; initial: string; onClose: () => void }) {
  const [label, setLabel] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const queryClient = useQueryClient();

  const save = async (close: () => void) => {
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
    <Sheet label={t('history.renameTitle')} onClose={onClose} locked={busy}>
      {(close) => (
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            void save(close);
          }}
        >
          <h2 className="m-0 text-card-title font-bold">{t('history.renameTitle')}</h2>
          <TextField
            autoFocus
            label={t('history.renameLabel')}
            placeholder={t('history.renamePlaceholder')}
            maxLength={20}
            value={label}
            onChange={(e) => setLabel(e.target.value)}
          />
          <p className="m-0 text-small text-ink-muted">{t('history.renameHint')}</p>
          {error && <p role="alert" className="m-0 text-small text-error">{error}</p>}
          <Button type="submit" disabled={busy}>{t('history.renameSave')}</Button>
        </form>
      )}
    </Sheet>
  );
}
