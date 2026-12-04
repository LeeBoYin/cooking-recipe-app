import { useCallback } from 'react';
import { t } from '../i18n/index.ts';
import { publicOrigin } from '../data/publicOrigin.ts';
import { useToast } from '../features/shell/Toast.tsx';
import { cookShareUrl, shareOrCopy } from './shareLink.ts';

// 分享一筆紀錄的連結（02 L）：系統分享選單，不支援時複製。紀錄還沒載入時也能呼叫（hook 不能放在提早 return 之後），分享動作什麼都不做
export function useShareCook(cook: { id: string; title: string } | null | undefined) {
  const toast = useToast();
  const id = cook?.id;
  const title = cook?.title;
  return useCallback(async () => {
    if (!id || title === undefined) return;
    const r = await shareOrCopy(t('cook.share.message', { dish: title, url: cookShareUrl(publicOrigin(), id) }));
    if (r === 'copied') toast(t('cook.share.copied'));
    else if (r === 'failed') toast(t('cook.share.failed'));
  }, [id, title, toast]);
}
