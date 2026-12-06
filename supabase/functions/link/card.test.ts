import { assertEquals } from 'jsr:@std/assert@1';
import { decodeHtml, decodeEntities, facebookTitle, fetchStatusOf, instagramTitle, parseOEmbed, parseOpenGraph } from './card.ts';

Deno.test('OpenGraph：標題、縮圖（相對網址補全）、站名、類型，HTML 實體解碼', () => {
  const html = `<html><head><meta charset="utf-8">
    <meta property="og:title" content="紅燒肉 &amp; 滷蛋 &#x597d;">
    <meta property='og:image' content='/img/a.jpg'>
    <meta property="og:site_name" content="愛料理">
    <meta property="og:type" content="Article">
    <title>備用標題</title></head><body><meta property="og:title" content="不該讀 body"></body></html>`;
  assertEquals(parseOpenGraph(html, 'https://icook.tw/recipes/1'), {
    title: '紅燒肉 & 滷蛋 好',
    thumbnailUrl: 'https://icook.tw/img/a.jpg',
    siteName: '愛料理',
    type: 'article',
  });
});

Deno.test('OpenGraph：沒有 og 就用 <title>；縮圖不是 http(s) 就丟掉；標題截 300 字', () => {
  const m = parseOpenGraph(`<head><title> 一個\n 標題 </title><meta property="og:image" content="javascript:alert(1)"></head>`, 'https://example.com/');
  assertEquals(m.title, '一個 標題');
  assertEquals(m.thumbnailUrl, undefined);
  assertEquals(parseOpenGraph(`<head><meta property="og:title" content="${'字'.repeat(400)}"></head>`, 'https://example.com/').title?.length, 300);
});

Deno.test('oEmbed：只取需要的欄位，縮圖要是絕對的 http(s)', () => {
  assertEquals(parseOEmbed({ title: 'T', thumbnail_url: 'https://i.ytimg.com/a.jpg', provider_name: 'YouTube', type: 'video', html: '<iframe>' }),
    { title: 'T', thumbnailUrl: 'https://i.ytimg.com/a.jpg', siteName: 'YouTube', type: 'video' });
  assertEquals(parseOEmbed({ thumbnail_url: '/relative.jpg' }).thumbnailUrl, undefined);
  assertEquals(parseOEmbed(null), {});
  assertEquals(parseOEmbed('x'), {});
});

Deno.test('fetchStatusOf', () => {
  assertEquals(fetchStatusOf({ title: 'a', thumbnailUrl: 'https://x/y' }), 'ok');
  assertEquals(fetchStatusOf({ title: 'a' }), 'partial');
  assertEquals(fetchStatusOf({ thumbnailUrl: 'https://x/y' }), 'partial');
  assertEquals(fetchStatusOf({}), 'failed');
});

Deno.test('decodeHtml：依 content-type 或 meta 的 charset 解碼（Big5）', () => {
  const big5 = new Uint8Array([0xa7, 0x41, 0xa6, 0x6e]); // 「你好」
  assertEquals(decodeHtml(big5, 'text/html; charset=big5'), '你好');
  const withMeta = new Uint8Array([...new TextEncoder().encode('<meta charset="big5">'), ...big5]);
  assertEquals(decodeHtml(withMeta, 'text/html').endsWith('你好'), true);
  assertEquals(decodeHtml(new TextEncoder().encode('好'), 'text/html; charset=nonsense'), '好');
});

Deno.test('decodeEntities', () => {
  assertEquals(decodeEntities('a &lt;b&gt; &#39;c&#39; &unknown; &#0;'), "a <b> 'c' &unknown; &#0;");
});

Deno.test('Facebook 的標題：拿掉次數、只留第一行，只有「Facebook」不算', () => {
  assertEquals(facebookTitle('533K views &#xb7; 5.1K reactions | ｜清燉牛肉湯｜\n\n亞洲人的胃就是要喝湯！\n作法：…'), '｜清燉牛肉湯｜');
  assertEquals(facebookTitle('1.2萬次觀看 · 300 個心情 | 滷肉飯\n做法'), '滷肉飯');
  assertEquals(facebookTitle('\n  麻油雞 | 冬天\n'), '麻油雞 | 冬天');
  assertEquals(facebookTitle('Facebook'), undefined);
  assertEquals(facebookTitle(undefined), undefined);
  const html = '<meta property="og:title" content="10 views · 1 reaction | 蛋炒飯&#10;第二行"><meta property="og:type" content="video.other">';
  assertEquals(parseOpenGraph(html, 'https://www.facebook.com/x', { site: 'facebook' }).title, '蛋炒飯');
});

Deno.test('Instagram 的標題：拿掉作者與引號、只留第一行，沒有內文不算', () => {
  assertEquals(instagramTitle('Airi的日常 on Instagram: &quot;鹽昆布的第Ｎ種料理又來了！\n今天不做…\n&quot;'), '鹽昆布的第Ｎ種料理又來了！');
  assertEquals(instagramTitle('阿美 on Instagram: "滷肉飯"'), '滷肉飯');
  assertEquals(instagramTitle('阿美 在 Instagram：「麻油雞」'), '「麻油雞」');
  assertEquals(instagramTitle('Airi的日常在 Instagram: "鹽昆布的第Ｎ種料理又來了！\n今天"'), '鹽昆布的第Ｎ種料理又來了！');
  assertEquals(instagramTitle('阿美 on Instagram'), undefined);
  assertEquals(instagramTitle('阿美在 Instagram'), undefined);
  assertEquals(instagramTitle('Instagram'), undefined);
  assertEquals(instagramTitle(undefined), undefined);
});
