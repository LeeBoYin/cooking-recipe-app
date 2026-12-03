import { useState } from 'react';
import { LINK_I18N_KEY, LinkError, type Ancestor } from '../../data/links.ts';
import { usePhotoUrls, useResolveLink } from '../../data/hooks.ts';
import { t } from '../../i18n/index.ts';
import { Button } from '../../ui/Button.tsx';
import { Tag } from '../../ui/Tag.tsx';
import { useOriginInfo } from '../feed/CookOrigin.tsx';
import { AncestorCard } from '../links/AncestorCard.tsx';
import { Icon } from '../shell/Icon.tsx';
import { MAX_USES, type UsedItem } from '../uses/model.ts';
import { UsedCookRow } from '../uses/UsedCookRow.tsx';
import { UsesSheet } from '../uses/UsesSheet.tsx';

const FIELD = 'h-12 min-w-0 flex-1 rounded-full border border-solid border-line bg-surface px-3 text-body text-ink font-[inherit] placeholder:text-ink-muted';

// 17〈「參考了」區塊〉：階段一有連結與用了。每個來源一列（左邊標「連結」或「用了」、右邊 ✕），最後兩列「＋ 貼參考連結」「＋ 用了我做的…」（用了滿 5 個時後者隱藏）。
// 沒有任何來源時只剩標題與那一列，說明文字隱藏。
export function SourcesBlock({
  sources,
  onChange,
  uses,
  onUsesChange,
  selfId,
  cookedOn,
  continueCookId = null,
  onContinueRemove,
}: {
  sources: Ancestor[];
  onChange: (next: Ancestor[]) => void;
  uses: UsedItem[];
  onUsesChange: (next: UsedItem[]) => void;
  // 這一筆自己的 ID 與做的日期：挑「用了」時不列自己、不列比這一筆晚做的
  selfId: string;
  cookedOn: string;
  // 接著做的朋友那一筆（草稿才有；發佈後不能改）
  continueCookId?: string | null;
  onContinueRemove?: () => void;
}) {
  const [adding, setAdding] = useState(false);
  const [picking, setPicking] = useState(false);
  const usedUrls = usePhotoUrls(uses.flatMap((u) => (u.thumbPath && !u.deleted ? [u.thumbPath] : [])));
  const [url, setUrl] = useState('');
  const [error, setError] = useState<string | null>(null);
  const resolve = useResolveLink('cook');

  const submit = async () => {
    setError(null);
    try {
      const ancestor = await resolve.mutateAsync({ url: url.trim() });
      if (sources.some((s) => s.id === ancestor.id)) {
        setError(t('record.sources.duplicate'));
        return;
      }
      onChange([...sources, ancestor]);
      setUrl('');
      setAdding(false);
    } catch (e) {
      setError(t(LINK_I18N_KEY[e instanceof LinkError ? e.code : 'unknown']));
    }
  };

  // iPhone 讀剪貼簿會跳「允許貼上」，所以只在按鈕按下去時才讀（spikes 13-2）
  const paste = async () => {
    try {
      setUrl(await navigator.clipboard.readText());
    } catch {
      /* 沒允許就算了，讓使用者自己長按貼上 */
    }
  };

  return (
    <div>
      <h2 className="m-0 mb-1 text-caption font-normal text-ink-muted">{t('record.sources.title')}</h2>
      <div className="overflow-hidden rounded-card bg-surface [&>*+*]:border-t [&>*+*]:border-solid [&>*+*]:border-divider">
        {continueCookId && <ContinueRow cookId={continueCookId} onRemove={onContinueRemove} />}
        {sources.map((a) => (
          <div key={a.id} className="flex items-start gap-2 p-2">
            <Tag kind="type" className="mt-1 shrink-0">{t('record.sources.link')}</Tag>
            <div className="min-w-0 flex-1"><AncestorCard ancestor={a} /></div>
            <button
              type="button"
              aria-label={t('record.sources.remove')}
              onClick={() => onChange(sources.filter((s) => s.id !== a.id))}
              className="flex size-11 shrink-0 items-center justify-center border-0 bg-transparent text-ink-muted"
            >
              <Icon name="close" size={20} />
            </button>
          </div>
        ))}
        {uses.map((u) => (
          <div key={u.key} className="flex items-center gap-2 p-2">
            <Tag kind="type" className="shrink-0">{t('record.sources.uses')}</Tag>
            <div className="min-w-0 flex-1">
              <UsedCookRow item={u} url={u.thumbPath ? usedUrls.data?.[u.thumbPath] : undefined} />
            </div>
            <button
              type="button"
              aria-label={t('record.sources.remove')}
              onClick={() => onUsesChange(uses.filter((x) => x.key !== u.key))}
              className="flex size-11 shrink-0 items-center justify-center border-0 bg-transparent text-ink-muted"
            >
              <Icon name="close" size={20} />
            </button>
          </div>
        ))}
        {adding ? (
          <form
            className="flex flex-col gap-2 p-2"
            onSubmit={(e) => { e.preventDefault(); if (url.trim()) void submit(); }}
          >
            <div className="flex gap-2">
              <input
                autoFocus
                type="url"
                inputMode="url"
                aria-label={t('record.sources.urlLabel')}
                placeholder={t('record.sources.urlPlaceholder')}
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                className={FIELD}
              />
              <Button variant="secondary" onClick={() => void paste()}>{t('record.sources.paste')}</Button>
            </div>
            {error && <p role="alert" className="m-0 text-caption text-error">{error}</p>}
            <div className="flex justify-end gap-2">
              <Button variant="text" onClick={() => { setAdding(false); setError(null); setUrl(''); }}>{t('record.sources.cancel')}</Button>
              <Button type="submit" disabled={!url.trim() || resolve.isPending}>
                {resolve.isPending ? t('common.loading') : t('record.sources.submit')}
              </Button>
            </div>
          </form>
        ) : (
          <button
            type="button"
            onClick={() => setAdding(true)}
            className="flex min-h-12 w-full items-center gap-2 border-0 bg-transparent px-3 text-left font-[inherit] text-list text-ink-muted"
          >
            <Icon name="plus" size={20} />
            {t('record.sources.add')}
          </button>
        )}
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
          onPick={(item) => onUsesChange([...uses, item])}
          onClose={() => setPicking(false)}
        />
      )}
      {sources.length + uses.length + (continueCookId ? 1 : 0) > 0 && <p className="m-0 mt-1 text-small text-ink-muted">{t('record.sources.note')}</p>}
    </div>
  );
}

// 接著做的一列：「阿美的紅燒肉」，看不到那一筆時只寫「朋友的紀錄」
function ContinueRow({ cookId, onRemove }: { cookId: string; onRemove?: () => void }) {
  const info = useOriginInfo(cookId);
  const label = info.cook && info.authorName
    ? t('record.sources.continueOf', { name: info.authorName, dish: info.cook.title })
    : t('wish.fromFriend');
  return (
    <div className="flex items-center gap-2 p-2">
      <Tag kind="type" className="shrink-0">{t('record.sources.continue')}</Tag>
      <span className="min-w-0 flex-1 truncate text-list text-ink">{info.loading ? '' : label}</span>
      {onRemove && (
        <button
          type="button"
          aria-label={t('record.sources.remove')}
          onClick={onRemove}
          className="flex size-11 shrink-0 items-center justify-center border-0 bg-transparent text-ink-muted"
        >
          <Icon name="close" size={20} />
        </button>
      )}
    </div>
  );
}
