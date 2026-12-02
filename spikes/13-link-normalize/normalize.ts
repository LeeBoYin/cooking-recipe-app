// 1-06 驗證用：網址 → 統一鍵值。只用標準 JS／TS（之後可搬進 packages/core）。
// 短網址（SHORT_HOSTS）只標記「需要伺服器跟著轉址」，不在這裡連網。

export type Normalized =
  | { kind: 'key'; key: string; type: 'video' | 'post' }
  | { kind: 'short'; url: string } // 要先轉址再解析
  | { kind: 'url'; key: string; type: 'link' } // 其他網址：洗掉追蹤參數後的網址
  | { kind: 'invalid' };

const TRACKING = /^(utm_.*|si|fbclid|gclid|igshid|igsh|feature|ref|ref_src|xsec_.*|share_.*|_r|_t|is_from_webapp|sender_device|web_id|wtsid|mibextid)$/i;

const YT_ID = /^[A-Za-z0-9_-]{11}$/;

export function normalize(raw: string): Normalized {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return { kind: 'invalid' };
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return { kind: 'invalid' };
  const host = u.hostname.toLowerCase().replace(/^(www|m|mobile|music)\./, '');
  const parts = u.pathname.split('/').filter(Boolean);

  // YouTube
  if (host === 'youtu.be') {
    return YT_ID.test(parts[0] ?? '') ? { kind: 'key', key: `youtube:${parts[0]}`, type: 'video' } : { kind: 'invalid' };
  }
  if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    let id: string | undefined;
    if (parts[0] === 'watch') id = u.searchParams.get('v') ?? undefined;
    else if (['shorts', 'embed', 'live', 'v'].includes(parts[0])) id = parts[1];
    if (id && YT_ID.test(id)) return { kind: 'key', key: `youtube:${id}`, type: 'video' };
    return { kind: 'invalid' };
  }

  // TikTok
  if (host === 'vm.tiktok.com' || host === 'vt.tiktok.com' || (host === 'tiktok.com' && parts[0] === 't')) {
    return { kind: 'short', url: u.toString() };
  }
  if (host === 'tiktok.com') {
    const i = parts.indexOf('video');
    if (i >= 0 && /^\d+$/.test(parts[i + 1] ?? '')) return { kind: 'key', key: `tiktok:${parts[i + 1]}`, type: 'video' };
    return { kind: 'invalid' };
  }

  // Instagram（貼文、Reel、IGTV 同一組代碼；可帶 /username/ 前綴）
  if (host === 'instagram.com' || host === 'instagr.am') {
    const i = parts.findIndex((p) => ['p', 'reel', 'reels', 'tv'].includes(p));
    if (i >= 0 && /^[A-Za-z0-9_-]+$/.test(parts[i + 1] ?? '')) return { kind: 'key', key: `instagram:${parts[i + 1]}`, type: 'post' };
    return { kind: 'invalid' };
  }

  // Threads（threads.net 已轉到 threads.com）
  if (host === 'threads.net' || host === 'threads.com') {
    const i = parts.indexOf('post');
    if (i >= 0 && /^[A-Za-z0-9_-]+$/.test(parts[i + 1] ?? '')) return { kind: 'key', key: `threads:${parts[i + 1]}`, type: 'post' };
    return { kind: 'invalid' };
  }

  // 要先轉址的短網址
  if (host === 'fb.watch' || host === 'xhslink.com') return { kind: 'short', url: u.toString() };

  // 其他：洗掉追蹤參數、去掉 hash、host 小寫、拿掉結尾斜線
  for (const k of [...u.searchParams.keys()]) if (TRACKING.test(k)) u.searchParams.delete(k);
  u.searchParams.sort();
  u.hash = '';
  u.hostname = u.hostname.toLowerCase();
  let s = u.toString();
  if (u.pathname.length > 1 && s.endsWith('/') && !u.search) s = s.slice(0, -1);
  return { kind: 'url', key: s, type: 'link' };
}
