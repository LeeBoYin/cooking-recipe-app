import { useCallback } from 'react';
import { t } from '../i18n/index.ts';
import { publicOrigin } from '../data/publicOrigin.ts';
import { useToast } from '../features/shell/Toast.tsx';
import { cookShareUrl, shareOrCopy } from './shareLink.ts';

// 分享一筆紀錄的連結（02 L）：系統分享選單，不支援時複製
export function useShareCook(cook: { id: string; title: string }) {
  const toast = useToast();
  return useCallback(async () => {
    const r = await shareOrCopy(t('cook.share.message', { dish: cook.title, url: cookShareUrl(publicOrigin(), cook.id) }));
    if (r === 'copied') toast(t('cook.share.copied'));
    else if (r === 'failed') toast(t('cook.share.failed'));
  }, [cook.id, cook.title, toast]);
}
