// 改寫 index.html 的預覽卡片 meta（邀請連結與公開分享頁共用；Deno 2.1 相容，不依賴 Netlify 執行期）。

export interface OgTags {
  title: string;
  description: string;
  url: string;
  /** 沒給就維持 index.html 的預設值 */
  type?: string;
  image?: { url: string; type: string; alt: string };
}

// 寫進 HTML 屬性或 <title> 前完整跳脫，防止暱稱含引號或角括號造成 XSS
export function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

// index.html 裡已有的 <meta name|property="…" content="…">；用 callback 取代，內容裡的 $ 才不會被當成 replace 語法
function setMeta(html: string, attr: 'name' | 'property', key: string, value: string): string {
  return html.replace(
    new RegExp(`<meta\\s+${attr}="${key}"\\s+content="[^"]*"\\s*/?>`),
    () => `<meta ${attr}="${key}" content="${escapeHtml(value)}" />`,
  );
}

export function rewriteOgHtml(html: string, tags: OgTags): string {
  let out = html.replace(/<title>[^<]*<\/title>/, () => `<title>${escapeHtml(tags.title)}</title>`);
  out = setMeta(out, 'name', 'description', tags.description);
  out = setMeta(out, 'property', 'og:title', tags.title);
  out = setMeta(out, 'property', 'og:description', tags.description);
  out = setMeta(out, 'property', 'og:url', tags.url);
  if (tags.type) out = setMeta(out, 'property', 'og:type', tags.type);
  if (tags.image) {
    out = setMeta(out, 'property', 'og:image', tags.image.url);
    out = setMeta(out, 'property', 'og:image:type', tags.image.type);
    out = setMeta(out, 'property', 'og:image:alt', tags.image.alt);
  }
  return out;
}
