import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { CookError } from '../../data/cooks.ts';
import { useTextLimit } from '../../data/hooks.ts';
import { setWishShared, type Wish } from '../../data/wishes.ts';
import { t } from '../../i18n/index.ts';
import { requestPushAsk } from '../../pwa/pushAsk.ts';
import { Button } from '../../ui/Button.tsx';
import { Checkbox } from '../../ui/Checkbox.tsx';
import { MultilineInput } from '../../ui/MultilineInput.tsx';
import { Sheet } from '../../ui/Sheet.tsx';
import { useToast } from '../shell/Toast.tsx';

// 想做清單裡「之後才分享、取消分享、改動態的話」（02 C）：勾著時寫動態的話（可以不寫），朋友看到最新的內容。
// 取消分享後動態的話還在，再分享時沿用。
export function WishShareSheet({ wish, onClose }: { wish: Wish; onClose: () => void }) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const max = useTextLimit('wish_share_text');
  const [shared, setShared] = useState(wish.shared_to_feed || !wish.share_text ? true : false);
  const [text, setText] = useState(wish.share_text ?? '');
  const [saving, setSaving] = useState(false);

  const save = async (close: () => void) => {
    setSaving(true);
    try {
      await setWishShared(wish.id, shared, text.trim());
      void queryClient.invalidateQueries({ queryKey: ['wishes'] });
      void queryClient.invalidateQueries({ queryKey: ['published-cooks'] });
      toast(t('wish.shareSheet.saved'));
      if (shared) void requestPushAsk('wish_shared');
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
          <Checkbox label={t('wish.share.label')} hint={t('wish.share.hint')} checked={shared} onChange={setShared} />
          {shared && (
            <MultilineInput
              label={t('wish.shareText.label')}
              value={text}
              maxLength={max}
              placeholder={t('wish.shareText.placeholder')}
              onChange={setText}
            />
          )}
          <Button disabled={saving} onClick={() => void save(close)}>
            {saving ? t('common.loading') : t('wish.shareSheet.save')}
          </Button>
        </div>
      )}
    </Sheet>
  );
}
