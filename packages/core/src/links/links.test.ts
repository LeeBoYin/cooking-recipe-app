import { describe, expect, it } from 'vitest';
import { classifyKind, displayDomain, extractFirstUrl, parseLink, parseWebLink, youtubeEmbedUrl, type ParsedLink } from './links.ts';

const key = (u: string) => {
  const r = parseLink(u);
  return r.status === 'ok' ? r.key : r.status;
};
const ok = (u: string) => {
  const r = parseLink(u);
  if (r.status !== 'ok') throw new Error(`not ok: ${u}`);
  return r;
};

describe('YouTube', () => {
  const id = 'dQw4w9WgXcQ';
  it('各種寫法對到同一個鍵值與正式網址', () => {
    for (const u of [
      `https://youtu.be/${id}`, `https://youtu.be/${id}?si=abc`, `https://www.youtube.com/watch?v=${id}`,
      `https://www.youtube.com/watch?v=${id}&si=xyz&t=45s`, `https://m.youtube.com/watch?v=${id}&t=45`,
      `https://youtube.com/shorts/${id}?feature=share`, `https://www.youtube.com/embed/${id}`,
      `https://www.youtube-nocookie.com/embed/${id}`, `https://www.youtube.com/live/${id}`,
      `https://music.youtube.com/watch?v=${id}`, `HTTPS://WWW.YOUTUBE.COM/watch?v=${id}`, `  https://youtu.be/${id}  `,
    ]) {
      const r = ok(u);
      expect(r.key, u).toBe(`youtube:${id}`);
      expect(r.url).toBe(`https://www.youtube.com/watch?v=${id}`);
      expect(r.kind).toBe('video');
      expect(r.provider).toBe('youtube');
    }
  });
  it('不是單一影片的頁面當一般連結', () => {
    expect(ok('https://www.youtube.com/@someone').key).toBe('web:youtube.com/@someone');
    expect(ok('https://www.youtube.com/watch?v=short').provider).toBe('web');
    expect(ok('https://www.youtube.com/results?search_query=紅燒肉').kind).toBe('link');
  });
});

describe('TikTok', () => {
  it('完整網址', () => {
    const r = ok('https://www.tiktok.com/@scout2015/video/6718335390845095173?_r=1&_t=abc');
    expect(r.key).toBe('tiktok:6718335390845095173');
    expect(r.url).toBe('https://www.tiktok.com/@scout2015/video/6718335390845095173');
    expect(r.kind).toBe('video');
  });
  it('短網址要先轉址', () => {
    for (const u of ['https://vm.tiktok.com/ZMabc/', 'https://vt.tiktok.com/ZSabc/', 'https://www.tiktok.com/t/ZTabc/']) {
      expect(parseLink(u).status, u).toBe('short');
    }
  });
  it('舊式與個人頁當一般連結', () => {
    expect(ok('https://www.tiktok.com/@scout2015').provider).toBe('web');
    expect(ok('https://m.tiktok.com/v/6718335390845095173.html').provider).toBe('web');
  });
});

describe('Instagram', () => {
  it('貼文、Reel、帳號前綴、追蹤參數', () => {
    for (const u of [
      'https://www.instagram.com/p/C1a2B3c/', 'https://instagram.com/p/C1a2B3c?igsh=xyz&utm_source=qr',
      'https://www.instagram.com/someone/p/C1a2B3c/', 'https://www.instagram.com/reel/C1a2B3c/?igsh=abc',
      'https://www.instagram.com/reels/C1a2B3c/', 'https://instagr.am/tv/C1a2B3c',
    ]) {
      const r = ok(u);
      expect(r.key, u).toBe('instagram:C1a2B3c');
      expect(r.kind, u).toBe(/\/(reels?|tv)\//.test(u) ? 'video' : 'post');
    }
  });
  it('帳號首頁當一般連結', () => {
    expect(ok('https://www.instagram.com/someone/').provider).toBe('web');
  });
});

describe('Threads', () => {
  it('threads.net 與 threads.com 對到同一個鍵值', () => {
    expect(key('https://www.threads.net/@someone/post/C1a2B3c')).toBe('threads:C1a2B3c');
    expect(key('https://www.threads.com/@someone/post/C1a2B3c?xmt=1')).toBe('threads:C1a2B3c');
    expect(ok('https://www.threads.net/@someone/post/C1a2B3c').kind).toBe('post');
  });
});

describe('短網址與貼文網站', () => {
  it('fb.watch、xhslink.com、facebook 分享連結要先轉址', () => {
    expect(parseLink('https://fb.watch/abc123/').status).toBe('short');
    expect(parseLink('http://xhslink.com/a/AbC').status).toBe('short');
    expect(parseLink('https://www.facebook.com/share/v/1AbC/').status).toBe('short');
  });
  it('Facebook、小紅書的一般網址是貼文', () => {
    expect(ok('https://www.facebook.com/someone/posts/123').kind).toBe('post');
    expect(ok('https://www.xiaohongshu.com/explore/65abc').kind).toBe('post');
  });
  it('Facebook 的影片與 Reel 是影片，同一支影片的各種網址配在一起', () => {
    const key = 'web:facebook.com/watch?v=1852196449564912';
    for (const u of [
      'https://www.facebook.com/reel/1852196449564912?fs=e&rdid=skl6NMm0h4WYQCcW',
      'https://m.facebook.com/reel/1852196449564912/',
      'https://www.facebook.com/watch/?v=1852196449564912&ref=sharing',
      'https://www.facebook.com/61594386921648/videos/1852196449564912/',
      'https://www.facebook.com/somepage/videos/%E6%B8%85%E7%87%89/1852196449564912/',
    ]) {
      const r = ok(u);
      expect(r.key, u).toBe(key);
      expect(r.kind, u).toBe('video');
      expect(r.url, u).toBe('https://www.facebook.com/watch/?v=1852196449564912');
      expect(r.domain, u).toBe('facebook.com');
    }
    expect(ok('https://www.facebook.com/watch/').kind).toBe('post');
    expect(ok('https://www.facebook.com/reel/abc').kind).toBe('post');
  });
});

describe('其他網址', () => {
  it('洗掉追蹤參數、排序參數、去 hash 與結尾斜線、網域小寫、去 www', () => {
    const r = ok('HTTPS://www.Example.com/recipes/123/?utm_source=x&b=2&a=1&fbclid=zzz#top');
    expect(r.key).toBe('web:example.com/recipes/123?a=1&b=2');
    expect(r.url).toBe('https://www.example.com/recipes/123?a=1&b=2');
    expect(r.kind).toBe('link');
    expect(r.domain).toBe('example.com');
  });
  it('http 與 https 對到同一個鍵值', () => {
    expect(key('http://example.com/a')).toBe(key('https://example.com/a'));
  });
  it('網站根目錄', () => {
    expect(ok('https://example.com/').key).toBe('web:example.com');
    expect(ok('https://example.com').key).toBe('web:example.com');
  });
  it('有意義的參數保留', () => {
    expect(ok('https://example.com/recipe?id=42&utm_medium=x').key).toBe('web:example.com/recipe?id=42');
  });
});

describe('不合格的輸入', () => {
  it('不是網址、不是 http(s)、帶帳密、太長', () => {
    expect(parseLink('').status).toBe('invalid');
    expect(parseLink('紅燒肉').status).toBe('invalid');
    expect(parseLink('javascript:alert(1)').status).toBe('invalid');
    expect(parseLink('ftp://example.com/a').status).toBe('invalid');
    expect(parseLink('https://user:pw@example.com/a').status).toBe('invalid');
    expect(parseLink(`https://example.com/${'a'.repeat(2000)}`).status).toBe('invalid');
    expect(parseLink(`https://example.com/?q=${'a'.repeat(700)}`).status).toBe('invalid'); // 鍵值超過 600 字
  });
});

describe('classifyKind', () => {
  const web = ok('https://example.com/a') as Extract<ParsedLink, { status: 'ok' }>;
  it('網頁自己標的類型', () => {
    expect(classifyKind(web)).toBe('link');
    expect(classifyKind(web, { ogType: 'article' })).toBe('article');
    expect(classifyKind(web, { ogType: 'video.other' })).toBe('video');
    expect(classifyKind(web, { oembedType: 'video' })).toBe('video');
    expect(classifyKind(web, { ogType: 'website' })).toBe('link');
  });
  it('平台已確定的類型不被覆蓋', () => {
    const yt = ok('https://youtu.be/dQw4w9WgXcQ') as Extract<ParsedLink, { status: 'ok' }>;
    expect(classifyKind(yt, { ogType: 'article' })).toBe('video');
    const fb = ok('https://www.facebook.com/a/posts/1') as Extract<ParsedLink, { status: 'ok' }>;
    expect(classifyKind(fb, { ogType: 'video' })).toBe('post');
    const fbVideo = ok('https://www.facebook.com/reel/1') as Extract<ParsedLink, { status: 'ok' }>;
    expect(classifyKind(fbVideo)).toBe('video');
    expect(classifyKind(fbVideo, { ogType: 'website' })).toBe('video');
  });
});

describe('其他小工具', () => {
  it('displayDomain', () => {
    expect(displayDomain('https://www.example.com/a')).toBe('example.com');
    expect(displayDomain('nope')).toBe('');
  });
  it('extractFirstUrl 從分享文字抓網址', () => {
    expect(extractFirstUrl('看這個 https://youtu.be/dQw4w9WgXcQ?si=a 超好吃。')).toBe('https://youtu.be/dQw4w9WgXcQ?si=a');
    expect(extractFirstUrl('沒有網址')).toBeNull();
  });
  it('youtubeEmbedUrl 只給 YouTube', () => {
    expect(youtubeEmbedUrl('youtube:dQw4w9WgXcQ')).toContain('youtube-nocookie.com/embed/dQw4w9WgXcQ');
    expect(youtubeEmbedUrl('tiktok:1')).toBeNull();
  });
});

describe('parseWebLink', () => {
  it('不判斷平台', () => {
    const r = parseWebLink('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
    expect(r.status === 'ok' && r.provider).toBe('web');
    expect(parseWebLink('nope').status).toBe('invalid');
  });
});
