import { useEffect, useRef, useState, type ClipboardEvent } from 'react';
import { newId } from '@zhusha/core';
import { useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router';
import { CookError } from '../../data/cooks.ts';
import { dishNameInText } from '../../data/dishes.ts';
import { LINK_I18N_KEY, LinkError, type Ancestor } from '../../data/links.ts';
import { useResolveLink, useTextLimit } from '../../data/hooks.ts';
import { track } from '../../data/track.ts';
import { addWish, deleteWish } from '../../data/wishes.ts';
import { requestPushAsk } from '../../pwa/pushAsk.ts';
import { t } from '../../i18n/index.ts';
import { useUnsavedEdits } from '../../pwa/unsaved.ts';
import { Button } from '../../ui/Button.tsx';
import { Checkbox } from '../../ui/Checkbox.tsx';
import { MultilineInput } from '../../ui/MultilineInput.tsx';
import { TextField } from '../../ui/TextField.tsx';
import { refreshFeedAfterOwnPost } from '../feed/useFeed.ts';
import { AncestorCard } from '../links/AncestorCard.tsx';
import { IconButton } from '../../ui/IconButton.tsx';
import { Icon } from '../shell/Icon.tsx';
import { useToast } from '../shell/Toast.tsx';
import { CollectionChecklist, refreshCollections } from './collections.tsx';
import { autoAttachUrl, pastedUrl } from './model.ts';

export const TITLE_MAX = 60;

export interface WishInitial {
  title?: string;
  // 從朋友的哪一筆紀錄收進來
  sourceCookId?: string;
  // 從朋友的哪一則分享的想做按「我也想做」收進來；有網址的帶入同一個祖先
  sourceWishId?: string;
  ancestor?: Ancestor;
}

// 收進想做的表單（02 C、D；17 畫面 3）：備註只有自己看得到；「同時分享到動態」預設打勾，勾著時多一格「動態的話」，朋友看到的是這一段。
// 網址與菜名都要填（從朋友的紀錄或想做收進來的，來源已經是那一筆，不用網址）：
// 貼上網址（iPhone 複製後回來貼）立刻解析成祖先卡片；用打的要按輸入框裡的「加入這個網址」；從分享選單進來時打開就解析。
// 抓不到卡片也沒關係，只顯示網域，菜名自己填。
// withRecord：從分享進來時多一顆「直接發紀錄」，帶著菜名與來源進發紀錄。
export function WishForm({
  initialUrl,
  initial,
  withRecord = false,
  adding = false,
  collectionIds,
  onSaved,
}: {
  initialUrl?: string | null;
  initial?: WishInitial;
  withRecord?: boolean;
  // 從「＋」新增：用「新增」的文案；收下已經存在的內容用「收進想做」
  adding?: boolean;
  // 預先勾好的清單（從清單的頁面新增時）
  collectionIds?: string[];
  onSaved: () => void;
}) {
  const toast = useToast();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const resolve = useResolveLink('wish');
  const noteMax = useTextLimit('wish_note');
  const shareTextMax = useTextLimit('wish_share_text');
  const wishId = useRef(newId());
  const [url, setUrl] = useState(initialUrl ?? '');
  const [ancestor, setAncestor] = useState<Ancestor | null>(initial?.ancestor ?? null);
  const [linkError, setLinkError] = useState<string | null>(null);
  const [title, setTitle] = useState(initial?.title ?? '');
  const [note, setNote] = useState('');
  const [shared, setShared] = useState(true);
  const [shareText, setShareText] = useState('');
  const [saving, setSaving] = useState(false);
  const [collections, setCollections] = useState<string[]>(collectionIds ?? []);

  useUnsavedEdits(
    url.trim() !== (initialUrl ?? '') ||
      (ancestor?.id ?? null) !== (initial?.ancestor?.id ?? null) ||
      title !== (initial?.title ?? '') ||
      note.trim() !== '' ||
      shareText.trim() !== '',
  );

  // 抓到標題後，菜名還空著就用標題裡最長的字典菜名自動填；使用者已經打字就不動。找不到或出錯都算了
  const fillTitleFrom = async (text: string | null | undefined) => {
    if (!text) return;
    try {
      const name = await dishNameInText(text);
      if (name) setTitle((current) => (current.trim() === '' ? name.slice(0, TITLE_MAX) : current));
    } catch {
      /* 自動填只是幫忙，失敗就讓使用者自己填 */
    }
  };

  // 解析網址、接上祖先卡片；成功回傳祖先，失敗顯示錯誤並回傳 null
  const attach = async (raw: string, shareIn = false): Promise<Ancestor | null> => {
    const value = pastedUrl(raw);
    if (!value) return null;
    setLinkError(null);
    try {
      const resolved = await resolve.mutateAsync({ url: value, shareIn });
      setAncestor(resolved);
      setUrl('');
      void fillTitleFrom(resolved.title);
      return resolved;
    } catch (e) {
      setLinkError(t(LINK_I18N_KEY[e instanceof LinkError ? e.code : 'unknown']));
      return null;
    }
  };

  // 貼上網址：立刻抓，不用再按「加入這個網址」。用打的不自動抓，要按輸入框裡的按鈕（或 Enter），避免打字途中一直送。
  // 貼的內容不是網址就只放進欄位，讓使用者自己改
  const onPasteUrl = (e: ClipboardEvent<HTMLInputElement>) => {
    const pasted = autoAttachUrl(e.clipboardData.getData('text'));
    if (pasted) void attach(pasted);
  };

  // 存檔或直接發紀錄前：輸入框裡還有沒接上的網址就先接上；接不上就停下來（錯誤已顯示），不默默丟掉網址。
  // 回傳要用的祖先（沒有網址時是原本的）；undefined 表示要停下來
  const settleLink = async (): Promise<Ancestor | null | undefined> => {
    if (ancestor || url.trim() === '') return ancestor;
    const resolved = await attach(url);
    return resolved ?? undefined;
  };

  // 分享進來的網址：打開就解析一次
  const autoStarted = useRef(false);
  useEffect(() => {
    if (initialUrl && !autoStarted.current) {
      autoStarted.current = true;
      void attach(initialUrl, true);
    }
    // 只在進來時跑一次
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 網址與菜名都要有；從朋友的紀錄或想做收進來的，來源已經是那一筆，網址不用
  const linkRequired = !initial?.sourceCookId && !initial?.sourceWishId;
  const missingLink = linkRequired && !ancestor;
  const missingTitle = title.trim() === '';
  const canSave = !missingLink && !missingTitle && !saving && !resolve.isPending;
  // 正在讀網址時不提示：網址已經加進去了
  const missingHint = !resolve.isPending && (missingLink || missingTitle) ? t(missingLink && url.trim() !== '' ? 'wish.hint.pressAdd' : 'wish.hint.missing') : null;

  const save = async () => {
    if (!canSave) return;
    setSaving(true);
    try {
      const linked = await settleLink();
      if (linked === undefined) return;
      const wish = await addWish({
        id: wishId.current,
        title: title.trim(),
        note: note.trim() || null,
        ancestorId: linked?.id,
        sourceCookId: initial?.sourceCookId,
        sourceWishId: initial?.sourceWishId,
        shared,
        shareText: shareText.trim() || null,
        collectionIds: collections,
      });
      track('wish.add', {
        entry: initial?.sourceWishId ? 'friend_wish' : initial?.sourceCookId ? 'friend_cook' : initialUrl ? 'share_in' : linked ? 'link' : 'manual',
        shared,
      });
      if (collections.length > 0) {
        track('wish_collection.items_changed', { entry: 'wish_panel', added: collections.length, removed: 0 });
      }
      void queryClient.invalidateQueries({ queryKey: ['wishes'] });
      refreshCollections(queryClient);
      // 從朋友的想做按「我也想做」：動態上的按鈕要換成「已在想做」、人數也變了
      // 分享到動態的想做：回到動態就要看得到
      if (shared) refreshFeedAfterOwnPost(queryClient);
      if (initial?.sourceWishId || initial?.sourceCookId) {
        void queryClient.invalidateQueries({ queryKey: ['published-cooks'] });
        void queryClient.invalidateQueries({ queryKey: ['post-card'] });
      }
      if (shared) void requestPushAsk('wish_shared');
      onSaved();
      toast(t(adding ? 'wish.add.saved' : 'wish.saved'), {
        action: {
          label: t('wish.undo'),
          onClick: () => {
            void deleteWish(wish.id)
              .then(() => {
                refreshFeedAfterOwnPost(queryClient);
                refreshCollections(queryClient);
                return queryClient.invalidateQueries({ queryKey: ['wishes'] });
              })
              .catch(() => toast(t('wish.error.generic')));
          },
        },
      });
    } catch (e) {
      toast(e instanceof CookError && e.code === 'text_too_long' ? t('wish.error.tooLong') : t('wish.error.generic'));
    } finally {
      setSaving(false);
    }
  };

  // 先進 5a-0；換頁時面板會自己關掉
  const record = async () => {
    const linked = await settleLink();
    if (linked === undefined) return;
    void navigate('/record', { state: { from: { title: title.trim(), ancestor: linked } } });
  };

  // 從「＋」新增時，網址還沒加進來之前只有網址一格；加進來（抓不到卡片也算）後才展開菜名、分享與備註。
  // 從朋友的紀錄、想做收進來，或編輯舊的想做，一開始就有內容，直接展開
  const revealed = ancestor !== null || !adding || title.trim() !== '' || !!initial?.sourceCookId || !!initial?.sourceWishId;

  return (
    <div className="flex flex-col gap-3">
      {ancestor ? (
        <div className="flex items-start gap-1">
          <div className="min-w-0 flex-1"><AncestorCard ancestor={ancestor} /></div>
          <button
            type="button"
            aria-label={t('wish.link.remove')}
            onClick={() => setAncestor(null)}
            className="flex size-11 shrink-0 items-center justify-center border-0 bg-transparent text-ink-muted"
          >
            <Icon name="close" size={20} />
          </button>
        </div>
      ) : (
        <div className="flex flex-col gap-1">
          <TextField
            label={t('wish.link.label')}
            type="url"
            inputMode="url"
            autoComplete="off"
            placeholder={t('record.sources.urlPlaceholder')}
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            onPaste={onPasteUrl}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (url.trim() !== '' && !resolve.isPending) void attach(url); } }}
            trailing={
              <IconButton
                icon="send"
                filled
                small
                label={t('wish.link.add')}
                loading={resolve.isPending}
                disabled={url.trim() === ''}
                onClick={() => void attach(url)}
              />
            }
          />
          {/* 第一次用的人看得出這一格可以貼什麼；一開始填就收起 */}
          {url === '' && !resolve.isPending && !linkError && <p className="m-0 text-small text-ink-muted">{t('wish.link.hint')}</p>}
          {resolve.isPending && url.trim() === '' && <p role="status" className="m-0 text-caption text-ink-muted">{t('common.loading')}</p>}
          {linkError && <p role="alert" className="m-0 text-caption text-error">{linkError}</p>}
        </div>
      )}

      {revealed && (
        <>
          <TextField
            label={t('wish.title.label')}
            value={title}
            maxLength={TITLE_MAX}
            autoComplete="off"
            placeholder={t('record.write.dishNamePlaceholder')}
            onChange={(e) => setTitle(e.target.value)}
          />
          {ancestor && ancestor.fetch_status === 'failed' && title.trim() === '' && (
            <p className="m-0 -mt-2 text-small text-ink-muted">{t('wish.title.hintNoCard')}</p>
          )}
          <div className="flex flex-col gap-1">
            <Checkbox label={t('wish.share.label')} checked={shared} onChange={setShared} />
            {shared && (
              <MultilineInput
                ariaLabel={t('wish.shareText.label')}
                value={shareText}
                maxLength={shareTextMax}
                placeholder={t('wish.shareText.placeholder')}
                onChange={setShareText}
              />
            )}
          </div>
          <CollectionChecklist selected={collections} onChange={setCollections} />
          <MultilineInput
            label={t('wish.note.labelPrivate')}
            value={note}
            maxLength={noteMax}
            placeholder=""
            onChange={setNote}
          />
        </>
      )}

      <div className="flex flex-col gap-2">
        {/* 網址還沒加進來時，只有「打了網址卻沒按右邊的按鈕」才提示；新增與直接發紀錄等展開後才出現 */}
        {missingHint && !saving && (revealed || (missingLink && url.trim() !== '')) && (
          <p className="m-0 text-center text-small text-ink-muted">{missingHint}</p>
        )}
        {revealed && (
          <>
            <Button disabled={!canSave} onClick={() => void save()}>
              {saving ? t('common.loading') : t(adding ? 'wish.add.save' : 'wish.save')}
            </Button>
            {withRecord && (
              <Button variant="secondary" disabled={saving || resolve.isPending} onClick={() => void record()}>
                {t('wish.recordInstead')}
              </Button>
            )}
          </>
        )}
      </div>
    </div>
  );
}
