import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { CookError } from '../../data/cooks.ts';
import { useTextLimit } from '../../data/hooks.ts';
import { refreshFeedAfterOwnPost } from '../feed/useFeed.ts';
import { setWishShared, type Wish } from '../../data/wishes.ts';
import { t } from '../../i18n/index.ts';
import { useUnsavedEdits } from '../../pwa/unsaved.ts';
import { requestPushAsk } from '../../pwa/pushAsk.ts';
import { Button } from '../../ui/Button.tsx';
import { MultilineInput } from '../../ui/MultilineInput.tsx';
import { Sheet } from '../../ui/Sheet.tsx';
import { useToast } from '../shell/Toast.tsx';

// 想做卡片「選項 → 分享到動態」（02 C）：已經是要分享，沒有勾選框，只有動態的話（可以不寫）與「分享」。
// 取消分享後動態的話還在，再分享時沿用。
export function WishShareSheet({ wish, onClose }: { wish: Wish; onClose: () => void }) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const max = useTextLimit('wish_share_text');
  const [text, setText] = useState(wish.share_text ?? '');
  useUnsavedEdits(text !== (wish.share_text ?? ''));
  const [saving, setSaving] = useState(false);

  const save = async (close: () => void) => {
    setSaving(true);
    try {
      await setWishShared(wish.id, true, text.trim());
      void queryClient.invalidateQueries({ queryKey: ['wishes'] });
      refreshFeedAfterOwnPost(queryClient);
      toast(t('wish.shareSheet.saved'));
      void requestPushAsk('wish_shared');
      close();
    } catch (e) {
      toast(e instanceof CookError && e.code === 'text_too_long' ? t('wish.error.tooLong') : t('wish.error.generic'));
      setSaving(false);
    }
  };

  return (
    <Sheet label={t('wish.shareSheet.title')} onClose={onClose} size="tall" locked={saving}>
      {(close) => (
        <div className="flex flex-col gap-3">
          <h2 className="m-0 text-card-title font-bold">{t('wish.shareSheet.title')}</h2>
          <MultilineInput
            ariaLabel={t('wish.shareText.label')}
            value={text}
            maxLength={max}
            placeholder={t('wish.shareText.placeholder')}
            onChange={setText}
          />
          <Button disabled={saving} onClick={() => void save(close)}>
            {saving ? t('common.loading') : t('wish.shareSheet.save')}
          </Button>
        </div>
      )}
    </Sheet>
  );
}
