import { useState, type ClipboardEvent } from 'react';
import type { FriendCook } from '../../data/cooks.ts';
import { LINK_I18N_KEY, LinkError, type Ancestor } from '../../data/links.ts';
import type { WishWithAncestor } from '../../data/wishes.ts';
import { useResolveLink } from '../../data/hooks.ts';
import { t } from '../../i18n/index.ts';
import { Button } from '../../ui/Button.tsx';
import { IconButton } from '../../ui/IconButton.tsx';
import { Tag } from '../../ui/Tag.tsx';
import { useOriginInfo } from '../feed/CookOrigin.tsx';
import { AncestorCard } from '../links/AncestorCard.tsx';
import { autoAttachUrl, pastedUrl } from '../wish/model.ts';
import { Icon } from '../shell/Icon.tsx';
import { FriendCookSheet } from './FriendCookSheet.tsx';
import { useWishList, WishPickSheet, WishThumb, wishAddedText } from './WishPick.tsx';

const FIELD = 'h-12 w-full rounded-full border border-solid border-line bg-surface pl-3 pr-14 text-body text-ink font-[inherit] placeholder:text-ink-muted';
const ADD_ROW = 'flex min-h-12 w-full items-center gap-2 border-0 bg-transparent px-3 text-left font-[inherit] text-list text-ink-muted';

// 17〈「參考了」與「用了」區塊〉：「參考了」一張卡片，每個來源一列（左邊標「朋友」「想做」或「連結」、右邊 ✕），
// 最後幾列「＋ 貼參考連結」「＋ 從想做挑…」（已經有想做時隱藏）「＋ 接著朋友做的…」（已經有朋友時隱藏）。「用了」在 UsesBlock。
// 沒有任何來源時說明文字隱藏。這一頁只有草稿，所以朋友與想做都能拿掉；發佈後的編輯另外處理。
export function SourcesBlock({
  sources,
  onChange,
  wishId = null,
  onPickWish,
  onWishRemove,
  continueCookId = null,
  onPickContinue,
  onContinueRemove,
}: {
  sources: Ancestor[];
  onChange: (next: Ancestor[]) => void;
  // 從哪一則想做來的（草稿的 wish_id）；挑了之後那則想做的來源由上層一起帶進來
  // 發佈後的編輯沒有想做與接著做（不傳這幾個就不顯示那幾列）
  wishId?: string | null;
  onPickWish?: (wish: WishWithAncestor) => void;
  onWishRemove?: () => void;
  // 接著做的朋友那一筆（草稿才有；發佈後不能改）
  continueCookId?: string | null;
  onPickContinue?: (cook: FriendCook) => void;
  onContinueRemove?: () => void;
}) {
  const [adding, setAdding] = useState(false);
  const [sheet, setSheet] = useState<'wish' | 'friend' | null>(null);
  const [url, setUrl] = useState('');
  const [error, setError] = useState<string | null>(null);
  const resolve = useResolveLink('cook');

  const submit = async (raw: string) => {
    setError(null);
    try {
      const ancestor = await resolve.mutateAsync({ url: pastedUrl(raw) });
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

  // 貼上網址：立刻抓。用打的要按輸入框裡的「加入」（或 Enter）；貼的不是網址就只放進欄位
  const onPasteUrl = (e: ClipboardEvent<HTMLInputElement>) => {
    const pasted = autoAttachUrl(e.clipboardData.getData('text'));
    if (pasted && !resolve.isPending) void submit(pasted);
  };

  return (
    <div>
      <h2 className="m-0 mb-1 text-caption font-normal text-ink-muted">{t('record.sources.title')}</h2>
      <div className="shrink-0 overflow-hidden rounded-card bg-surface [&>*+*]:border-t [&>*+*]:border-solid [&>*+*]:border-divider">
        {continueCookId && <ContinueRow cookId={continueCookId} onRemove={onContinueRemove} />}
        {wishId && <WishRow wishId={wishId} onRemove={onWishRemove} />}
        {sources.map((a) => (
          <div key={a.id} className="flex items-start gap-2 p-2">
            <Tag kind="type" className="mt-1 shrink-0">{t('record.sources.link')}</Tag>
            <div className="min-w-0 flex-1"><AncestorCard ancestor={a} /></div>
            <RemoveButton onClick={() => onChange(sources.filter((s) => s.id !== a.id))} />
          </div>
        ))}
        {adding ? (
          <form
            className="flex flex-col gap-2 p-2"
            onSubmit={(e) => { e.preventDefault(); if (url.trim() && !resolve.isPending) void submit(url); }}
          >
            <div className="relative">
              <input
                autoFocus
                type="url"
                inputMode="url"
                aria-label={t('record.sources.urlLabel')}
                placeholder={t('record.sources.urlPlaceholder')}
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                onPaste={onPasteUrl}
                className={FIELD}
              />
              <div className="absolute right-2 top-1/2 -translate-y-1/2">
                <IconButton type="submit" icon="send" filled small label={t('record.sources.submit')} loading={resolve.isPending} disabled={!url.trim()} />
              </div>
            </div>
            {error && <p role="alert" className="m-0 text-caption text-error">{error}</p>}
            <div className="flex justify-end gap-2">
              <Button variant="text" onClick={() => { setAdding(false); setError(null); setUrl(''); }}>{t('record.sources.cancel')}</Button>
            </div>
          </form>
        ) : (
          <button type="button" data-press="fill" onClick={() => setAdding(true)} className={ADD_ROW}>
            <Icon name="plus" size={20} />
            {t('record.sources.add')}
          </button>
        )}
        {!wishId && onPickWish && (
          <button type="button" data-press="fill" onClick={() => setSheet('wish')} className={ADD_ROW}>
            <Icon name="plus" size={20} />
            {t('record.sources.addWish')}
          </button>
        )}
        {!continueCookId && onPickContinue && (
          <button type="button" data-press="fill" onClick={() => setSheet('friend')} className={ADD_ROW}>
            <Icon name="plus" size={20} />
            {t('record.sources.addContinue')}
          </button>
        )}
      </div>
      {sheet === 'wish' && onPickWish && <WishPickSheet onPick={onPickWish} onClose={() => setSheet(null)} />}
      {sheet === 'friend' && onPickContinue && <FriendCookSheet onPick={onPickContinue} onClose={() => setSheet(null)} />}
      {sources.length + (wishId ? 1 : 0) + (continueCookId ? 1 : 0) > 0 && <p className="m-0 mt-1 text-small text-ink-muted">{t('record.sources.note')}</p>}
    </div>
  );
}

function RemoveButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      aria-label={t('record.sources.remove')}
      onClick={onClick}
      className="flex size-11 shrink-0 items-center justify-center border-0 bg-transparent text-ink-muted"
    >
      <Icon name="close" size={20} />
    </button>
  );
}

// 接著做的一列：「朋友　阿美的紅燒肉」，看不到那一筆時只寫「朋友的紀錄」
function ContinueRow({ cookId, onRemove }: { cookId: string; onRemove?: () => void }) {
  const info = useOriginInfo(cookId);
  const label = info.cook && info.authorName
    ? t('record.sources.continueOf', { name: info.authorName, dish: info.cook.title })
    : t('wish.fromFriend');
  return (
    <div className="flex items-center gap-2 p-2">
      <Tag kind="type" className="shrink-0">{t('record.sources.friend')}</Tag>
      <span className="min-w-0 flex-1 truncate text-list text-ink">{info.loading ? '' : label}</span>
      {onRemove && <RemoveButton onClick={onRemove} />}
    </div>
  );
}

// 想做的一列：縮圖、想做的菜名、「12/1 收進來」。那則想做已經不在清單裡時只寫「想做」
function WishRow({ wishId, onRemove }: { wishId: string; onRemove?: () => void }) {
  const wishes = useWishList();
  const wish = wishes.data?.find((w) => w.id === wishId) ?? null;
  return (
    <div className="flex items-center gap-2 p-2">
      <Tag kind="type" className="shrink-0">{t('record.sources.wish')}</Tag>
      {wish && <WishThumb wish={wish} />}
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-list text-ink">{wish ? wish.title : wishes.isPending ? '' : t('record.wish.unknown')}</span>
        {wish && <span className="text-small text-ink-muted">{wishAddedText(wish.created_at)}</span>}
      </span>
      {onRemove && <RemoveButton onClick={onRemove} />}
    </div>
  );
}
