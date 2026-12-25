import { assert, assertEquals, assertRejects } from 'jsr:@std/assert@1';
import {
  buildLinksPrompt, buildLinksRequest, checkLinks, cleanTitle, isSiteName, isUrlTitle, linksCostUsd, type LinksContext, type LinksRequest, type LinksResponse,
  readSearches, readUrls, runLinksTurn, SITES, siteOf, urlKey,
} from './seasonal-links.ts';

const CTX: LinksContext = { name: '茼蒿', aliases: ['打某菜', 'しゅんぎく', 'garland chrysanthemum'], group: 'vegetable', month: 1, previous: [], hidden: [] };
const A = 'https://www.agriharvest.tw/archives/1';
const B = 'https://www.newsmarket.com.tw/blog/2/';
const result = (url: string, title = '茼蒿怎麼挑') => ({ url, title, pageAge: null });
const site = (source: string) => SITES.find((s) => s.source === source)!;

function response(over: Partial<LinksResponse> = {}, searches = 1): LinksResponse {
  return {
    model: 'claude-sonnet-5-5', stop_reason: 'end_turn', content: [],
    usage: { input_tokens: 10_000, output_tokens: 300, server_tool_use: { web_search_requests: searches } },
    ...over,
  };
}
const SEARCH = [
  { type: 'server_tool_use', id: 's1', name: 'web_search', input: { query: '茼蒿 挑選' } },
  {
    type: 'web_search_tool_result', tool_use_id: 's1', content: [
      { type: 'web_search_result', url: A, title: '茼蒿 - 農傳媒', page_age: 'April 30, 2025', encrypted_content: 'x' },
      { type: 'web_search_result', url: `${A}/`, title: '重複的', encrypted_content: 'x' },
    ],
  },
];
const JSON_TEXT = JSON.stringify({ schemaVersion: 1, urls: [A] });

Deno.test('提示：只送中文別名；有上個月的與拿掉過的才附上', () => {
  const plain = buildLinksPrompt(CTX).user;
  assert(plain.includes('打某菜') && !plain.includes('しゅんぎく') && !plain.includes('garland'));
  assert(plain.includes('1 月') && !plain.includes('上個月的文章') && !plain.includes('不要再選'));
  const full = buildLinksPrompt({ ...CTX, aliases: [], previous: [{ url: A, title: '舊文章' }], hidden: [B] }).user;
  assert(full.includes(`舊文章：${A}`) && full.includes(B) && !full.includes('別名'));
});

Deno.test('請求：照規格的模型與上限，最多搜 2 次，網站不帶 https 與萬用字元', () => {
  const req = buildLinksRequest(CTX);
  assertEquals([req.model, req.max_tokens, req.output_config.effort], ['claude-sonnet-5-5', 1500, 'low']);
  assertEquals(req.tools[0].max_uses, 2);
  assertEquals(req.tools[0].allowed_domains.length, 6);
  assert(req.tools[0].allowed_domains.includes('newsmarket.com.tw/blog'));
  assert(req.tools[0].allowed_domains.every((d) => !d.includes('://') && !d.includes('*')));
});

Deno.test('pause_turn：原封不動接著送，用量與搜尋次數加起來', async () => {
  const sent: LinksRequest[] = [];
  const replies = [response({ stop_reason: 'pause_turn', content: SEARCH }), response({ content: [{ type: 'text', text: JSON_TEXT }] })];
  const turn = await runLinksTurn((r) => (sent.push(r), Promise.resolve(replies[sent.length - 1])), buildLinksRequest(CTX));
  assertEquals(sent.map((r) => r.messages.length), [1, 2]);
  assertEquals(sent[1].messages[1], { role: 'assistant', content: SEARCH });
  assertEquals([turn.requests, turn.searches, turn.usage.inputTokens, turn.usage.outputTokens], [2, 2, 20_000, 600]);
  assertEquals(readUrls(turn), [A]);
  // 2 萬輸入 0.04、600 輸出 0.006、2 次搜尋 0.02
  assertEquals(Number(linksCostUsd(turn).toFixed(6)), 0.066);
});

Deno.test('一直 pause_turn 也會停，不當成有結果', async () => {
  let calls = 0;
  const turn = await runLinksTurn(() => (calls++, Promise.resolve(response({ stop_reason: 'pause_turn' }))), buildLinksRequest(CTX));
  assertEquals([calls, readUrls(turn)], [3, null]);
});

Deno.test('接著送的那一次失敗：前面花的已經交出去', async () => {
  let calls = 0;
  let spent = 0;
  await assertRejects(() =>
    runLinksTurn(
      () => (calls++ === 0 ? Promise.resolve(response({ stop_reason: 'pause_turn' })) : Promise.reject(new Error('down'))),
      buildLinksRequest(CTX),
      (t) => (spent = linksCostUsd(t)),
    )
  );
  assert(spent > 0);
});

Deno.test('讀搜尋：結果去掉重複，失敗的留代號', () => {
  const got = readSearches([...SEARCH, { type: 'web_search_tool_result', content: { type: 'web_search_tool_result_error', error_code: 'unavailable' } }]);
  assertEquals(got.queries, ['茼蒿 挑選']);
  assertEquals(got.results, [{ url: A, title: '茼蒿 - 農傳媒', pageAge: 'April 30, 2025' }]);
  assertEquals(got.errors, ['unavailable']);
});

Deno.test('讀答案：用最後一塊文字、切成幾塊也行；截斷、拒答、格式不對都是 null', () => {
  const read = (texts: string[], stopReason = 'end_turn') =>
    readUrls({ stopReason, blocks: [{ type: 'text', text: '我先搜尋' }, ...SEARCH, ...texts.map((text) => ({ type: 'text', text }))] });
  assertEquals(read(['找到了：', JSON_TEXT]), [A]);
  assertEquals(read([JSON_TEXT.slice(0, 20), JSON_TEXT.slice(20)]), [A]);
  assertEquals(read(['{"schemaVersion":1,"urls":[]}']), []);
  assertEquals(read([JSON_TEXT], 'max_tokens'), null);
  assertEquals(read([JSON_TEXT], 'refusal'), null);
  assertEquals(read(['沒有找到']), null);
  assertEquals(read(['{"urls":[]}']), null);
  assertEquals(read([]), null);
});

Deno.test('網站：包含子網域；上下游只收 /blog；很像的網域不收', () => {
  assertEquals(siteOf(A)?.source, 'agriharvest');
  assertEquals(siteOf(B)?.source, 'newsmarket');
  for (const bad of ['https://www.newsmarket.com.tw/shop/1', 'https://www.newsmarket.com.tw/blogger', 'https://fakeagriharvest.tw/1', 'https://agriharvest.tw.evil.com/1', '不是網址']) {
    assertEquals(siteOf(bad), null, bad);
  }
});

Deno.test('網址比對：不管 www、斜線、追蹤參數、編碼；內容的參數要一樣', () => {
  assertEquals(urlKey('https://www.foodnext.net/a/?utm_source=x#top'), urlKey('https://foodnext.net/a'));
  assertEquals(urlKey('https://agriharvest.tw/茼蒿'), urlKey('https://agriharvest.tw/%E8%8C%BC%E8%92%BF'));
  assert(urlKey('https://fae.moa.gov.tw/t.php?id=1') !== urlKey('https://fae.moa.gov.tw/t.php?id=2'));
});

Deno.test('標題：拿掉尾巴的網站名稱，不切到內文', () => {
  assertEquals(cleanTitle('茼蒿怎麼挑 - 農傳媒', site('agriharvest')), '茼蒿怎麼挑');
  assertEquals(cleanTitle('澎湖土魠魚 - 微笑台灣 - 用深度旅行體驗鄉鎮魅力', site('smiletaiwan')), '澎湖土魠魚');
  assertEquals(cleanTitle('軟絲和透抽｜食力 foodNEXT‧食事求實的知識頻道', site('foodnext')), '軟絲和透抽');
  assertEquals(cleanTitle('草莓的一年 | 上下游News&Market', site('newsmarket')), '草莓的一年');
  assertEquals(cleanTitle('土魠魚上市 @ 食力foodNEXT‧食事求實的知識頻道', site('foodnext')), '土魠魚上市');
  assertEquals(cleanTitle('你採的草莓 - 微笑台灣編輯室', site('smiletaiwan')), '你採的草莓');
  assertEquals(cleanTitle('濁水溪-上下游的高麗菜', site('newsmarket')), '濁水溪-上下游的高麗菜');
  assertEquals(cleanTitle('農傳媒', site('agriharvest')), '農傳媒');
});

Deno.test('標題只有網站名稱：差幾個字也擋；有內容的不擋', () => {
  for (const t of ['農業部食農教育資源整合平臺', '食農教育資訊整合平台', '農業知識入口網 首頁', '農業知識入口網-農業部', '農傳媒', '上下游News&Market', '食力 foodNEXT', 'foodNEXT', '微笑臺灣', '｜']) assert(isSiteName(t), t);
  for (const t of ['茼蒿', '高麗菜的百變神功', '食農教育-草莓', '康氏馬加鰆(土魠)', '上下游的河川', '農業知識', '不結球白菜｜食農教育資訊整合平臺', '食力的來源']) assert(!isSiteName(t), t);
});

Deno.test('標題是網址：完整的、截斷的、沒有 https 的都擋；有內容的不擋', () => {
  for (const t of ['https://kmweb.moa.gov.tw/theme_data.php?theme=news...', ' http://kmweb.moa.gov.tw/9 ', 'www.foodnext.net', 'fae.moa.gov.tw/map/food_item.php?id=42']) assert(isUrlTitle(t), t);
  for (const t of ['柳丁', '365天 結結實實的橙意', 'https://kmweb.moa.gov.tw 柳丁怎麼挑', '3.5 公斤的高麗菜', 'foodNEXT']) assert(!isUrlTitle(t), t);
});

Deno.test('檢查：合格的照 AI 的順序，標題與網址用搜尋結果的', () => {
  const { links, rejected } = checkLinks(CTX, [result(A, '茼蒿 - 農傳媒'), result(B)], [B.replace('www.', ''), A]);
  assertEquals(links, [{ url: B, title: '茼蒿怎麼挑', source: 'newsmarket' }, { url: A, title: '茼蒿', source: 'agriharvest' }]);
  assertEquals(rejected, []);
});

Deno.test('檢查：不合格的丟掉並記原因', () => {
  const more = [3, 4, 5].map((n) => `https://www.foodnext.net/${n}`);
  const http = 'http://kmweb.moa.gov.tw/9';
  const blank = 'https://fae.moa.gov.tw/8';
  const bare = 'https://fae.moa.gov.tw/food_item.php?type=AS08&id=81';
  const address = 'https://kmweb.moa.gov.tw/theme_data.php?theme=news&id=54197';
  const { links, rejected } = checkLinks(
    { ...CTX, hidden: [B] },
    [result(A), result(B), result(http), result(blank, ' '), result(bare, '農業部食農教育資源整合平臺'), result(address, 'https://kmweb.moa.gov.tw/theme_data.php?theme=news... - 農業知識入口網'), ...more.map((u) => result(u))],
    [B, 'https://example.com/1', 'https://agriharvest.tw/made-up', http, blank, bare, address, A, `${A}/`, ...more],
  );
  assertEquals(links.map((l) => l.url), [A, more[0], more[1]]);
  assertEquals(rejected.map((r) => r.reason), ['hidden', 'not_listed', 'not_in_results', 'not_https', 'no_title', 'site_name_only', 'url_title', 'duplicate', 'too_many']);
});

Deno.test('檢查：上個月的文章不在這次的搜尋結果裡也能沿用，拿掉過的不行', () => {
  const previous = [{ url: A, title: '舊文章' }];
  assertEquals(checkLinks({ ...CTX, previous }, [], [A]).links.map((l) => l.title), ['舊文章']);
  assertEquals(checkLinks({ ...CTX, previous, hidden: [A] }, [], [A]).links, []);
});
