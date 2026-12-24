// 邀請連結動態 OG Meta 的純邏輯（Deno 2.1 相容，不依賴 Netlify 執行期，方便單元測試）。
import { spaced } from '../../packages/core/src/text/spacing.ts';
import { escapeHtml, rewriteOgHtml } from './og-html.ts';

export { escapeHtml, rewriteOgHtml };

export interface InviteOgTags {
  title: string;
  description: string;
  url: string;
}

// 從 /invite/<token> 取出 token；容許尾端斜線，不接受子路徑或長度不符的值
export function extractInviteToken(pathname: string): string | null {
  const match = /^\/invite\/([^/]+)\/?$/.exec(pathname);
  if (!match) return null;
  let token: string;
  try {
    token = decodeURIComponent(match[1]);
  } catch {
    return null;
  }
  if (token.length < 16 || token.length > 200) return null;
  return token;
}

export function normalizeInviterName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.replace(/\s+/g, ' ').trim();
  if (!trimmed) return null;
  return [...trimmed].slice(0, 30).join('');
}

// 依是否有邀請者暱稱產出對應的 OG 文案（01〈說話的方式〉、02 L〈連結預覽卡片〉）
export function buildInviteOgTags(origin: string, token: string, rawInviterName: unknown): InviteOgTags {
  const base = origin.replace(/\/+$/, '');
  const url = `${base}/invite/${encodeURIComponent(token)}`;
  const name = normalizeInviterName(rawInviterName);
  if (name) {
    return {
      title: spaced`${name}邀請你一起用「煮啥」`,
      description: spaced`只給朋友看的料理小地方。點進來看看${name}最近煮了什麼，一起把菜越做越好。`,
      url,
    };
  }
  return {
    title: '一起用「煮啥」',
    description: '只給朋友看的料理小地方。記下自己做的每一次，也看朋友今天煮了什麼。',
    url,
  };
}
