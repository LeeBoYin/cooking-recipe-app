// 參考連結（16 第六節 `link`）：貼上或分享進來的網址交給後端解析成祖先卡片。
// 前端不直接抓外部網頁；先用 packages/core 的 parseLink 判斷是不是網址。
import { parseLink } from '@zhusha/core';
import { supabase } from './supabase.ts';
import type { Row } from './types.ts';

export type Ancestor = Row<'ancestors'>;

export type LinkErrorCode = 'invalid_url' | 'rate_limited' | 'network' | 'unknown';

export class LinkError extends Error {
  constructor(public code: LinkErrorCode) {
    super(code);
    this.name = 'LinkError';
  }
}

// 後端回應的錯誤碼 → 畫面用的代碼
export function toLinkError(body: unknown): LinkError {
  const code = (body as { error?: unknown } | null)?.error;
  if (code === 'invalid_url' || code === 'invalid_input') return new LinkError('invalid_url');
  if (code === 'rate_limited') return new LinkError('rate_limited');
  return new LinkError('unknown');
}

export const LINK_I18N_KEY: Record<LinkErrorCode, 'link.error.invalid' | 'link.error.rateLimited' | 'link.error.network' | 'link.error.unknown'> = {
  invalid_url: 'link.error.invalid',
  rate_limited: 'link.error.rateLimited',
  network: 'link.error.network',
  unknown: 'link.error.unknown',
};

// 解析一個網址。抓不到卡片不是錯誤：回 fetch_status = 'failed'（只有網域與連結）
export async function resolveLink(url: string): Promise<Ancestor> {
  if (parseLink(url).status === 'invalid') throw new LinkError('invalid_url');
  try {
    const { data, error } = await supabase().functions.invoke('link', { body: { url } });
    if (error) {
      const context = (error as { context?: unknown }).context;
      if (context instanceof Response) throw toLinkError(await context.json().catch(() => null));
      throw new LinkError('network');
    }
    return (data as { ancestor: Ancestor }).ancestor;
  } catch (e) {
    throw e instanceof LinkError ? e : new LinkError('network');
  }
}
