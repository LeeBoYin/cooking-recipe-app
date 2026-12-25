// 延伸閱讀試跑：食材的資料、整理結果、寫成看得懂的報告。純邏輯，不碰網路。說明見同資料夾的 README.md。
import { calendar } from '../../packages/dishes/src/index.ts';
import { ingredients } from '../../packages/ingredients/src/index.ts';
import {
  checkLinks, type LinksContext, linksCostUsd, type LinksTurn, type PickedLink, readSearches, readUrls, type RejectReason, type SearchResult,
  SITES, siteOf, urlKey,
} from '../../supabase/functions/background-jobs/seasonal-links.ts';

export const MONTH = 1;
export const TRIAL_ITEMS = ['高麗菜', '茼蒿', '土魠魚', '軟絲', '草莓'];
export const ITEMS_PER_MONTH = 12;

// 和第二步的 seasonal_links_context 同樣的內容；試跑沒有上個月的文章，也沒有拿掉過的
export function trialContext(name: string): LinksContext | null {
  const item = calendar.items.find((i) => i.name === name && i.months.includes(MONTH));
  if (!item) return null;
  const aliases = ingredients.find((i) => i.id === item.ingredientId)?.aliases ?? [];
  return { name, aliases: [...aliases], group: item.group, month: MONTH, previous: [], hidden: [] };
}

export interface ItemReport {
  name: string;
  status: 'ok' | 'no_answer' | 'api_error'; // no_answer：被截斷、拒答或格式不對
  error?: string;
  stopReason: string | null;
  links: PickedLink[];
  rejected: { url: string; reason: RejectReason }[];
  notPicked: SearchResult[]; // 搜尋結果裡沒有放進來的
  offList: string[]; // 搜尋結果裡不在名單上的網址：應該是空的，不是的話 allowed_domains 沒有照預期運作
  queries: string[];
  searchErrors: string[];
  searches: number;
  requests: number;
  usage: LinksTurn['usage'] | null;
  model: string | null;
  seconds: number;
  costUsd: number;
}

export function buildItemReport(ctx: LinksContext, turn: LinksTurn | null, seconds: number, error?: string): ItemReport {
  const { queries, results, errors } = readSearches(turn?.blocks ?? []);
  const urls = turn && !error ? readUrls(turn) : null;
  const { links, rejected } = checkLinks(ctx, results, urls ?? []);
  const picked = new Set(links.map((l) => urlKey(l.url)));
  return {
    name: ctx.name,
    status: error ? 'api_error' : urls ? 'ok' : 'no_answer',
    ...(error ? { error } : {}),
    stopReason: turn?.stopReason ?? null,
    links,
    rejected,
    notPicked: results.filter((r) => !picked.has(urlKey(r.url))),
    offList: results.filter((r) => !siteOf(r.url)).map((r) => r.url),
    queries,
    searchErrors: errors,
    searches: turn?.searches ?? 0,
    requests: turn?.requests ?? 0,
    usage: turn?.usage ?? null,
    model: turn?.model ?? null,
    seconds,
    costUsd: turn ? linksCostUsd(turn) : 0,
  };
}

// 平均只算有完整跑完的，連不上的那一樣會把平均拉低
export function summarize(items: ItemReport[]): { total: number; perItem: number; perMonth: number; counted: number } {
  const done = items.filter((i) => i.status !== 'api_error');
  const perItem = done.length > 0 ? done.reduce((s, i) => s + i.costUsd, 0) / done.length : 0;
  return { total: items.reduce((s, i) => s + i.costUsd, 0), perItem, perMonth: perItem * ITEMS_PER_MONTH, counted: done.length };
}

const REASONS: Record<RejectReason, string> = {
  not_https: '不是 https',
  not_listed: '網站不在名單上',
  hidden: '管理員拿掉過',
  not_in_results: '不在搜尋結果裡',
  duplicate: '重複',
  no_title: '沒有標題',
  url_title: '標題是網址',
  site_name_only: '標題只有網站名稱',
  too_many: '超過 3 篇',
};
const usd = (n: number) => `US$${n.toFixed(4)}`;
const siteName = (source: string) => SITES.find((s) => s.source === source)?.name ?? source;
// 標題來自網頁，拿掉會弄壞 Markdown 連結的符號
const link = (title: string, url: string) => `[${title.replace(/[[\]<>\\`\s]+/g, ' ').trim()}](<${url}>)`;

export function toMarkdown(items: ItemReport[], startedAt: string): string {
  const sum = summarize(items);
  const lines = [
    '# 延伸閱讀試跑', '',
    `${startedAt}，${MONTH} 月，${items.length} 樣。`, '',
    `- 這次花了 ${usd(sum.total)}（token 加搜尋費）`,
    `- 平均一樣 ${usd(sum.perItem)}（照 ${sum.counted} 樣算），一個月 ${ITEMS_PER_MONTH} 樣約 ${usd(sum.perMonth)}`, '',
    '| 食材 | 文章 | 搜尋 | 輸入 token | 輸出 token | 秒 | 費用 |', '|---|---|---|---|---|---|---|',
    ...items.map((i) => {
      const u = i.usage;
      const input = u ? u.inputTokens + u.cacheReadTokens + u.cacheWriteTokens : 0;
      return `| ${i.name} | ${i.links.length} | ${i.searches} | ${input} | ${u?.outputTokens ?? 0} | ${i.seconds} | ${usd(i.costUsd)} |`;
    }),
  ];
  for (const i of items) {
    lines.push('', `## ${i.name}`, '');
    if (i.status === 'api_error') lines.push(`**叫 API 失敗**：${i.error}`, '');
    if (i.status === 'no_answer') lines.push(`**沒有拿到可以用的答案**（stop_reason：${i.stopReason}）`, '');
    lines.push('選到的：', '');
    if (i.links.length === 0) lines.push('（沒有）');
    i.links.forEach((l, n) => lines.push(`${n + 1}. ${link(l.title, l.url)}（${siteName(l.source)}）`));
    if (i.rejected.length > 0) lines.push('', '被程式丟掉的：', '', ...i.rejected.map((r) => `- ${REASONS[r.reason]}：\`${r.url}\``));
    lines.push('', `搜尋的字：${i.queries.join('；') || '（沒有搜尋）'}`);
    if (i.searchErrors.length > 0) lines.push('', `搜尋失敗：${i.searchErrors.join('、')}`);
    if (i.offList.length > 0) lines.push('', `**搜尋結果裡有 ${i.offList.length} 個不在名單上的網址**：allowed_domains 沒有照預期運作。`);
    if (i.notPicked.length > 0) {
      lines.push('', '沒選的搜尋結果：', '', ...i.notPicked.map((r) => {
        const site = siteOf(r.url);
        return `- ${link(r.title, r.url)}（${site?.name ?? '不在名單上'}${r.pageAge ? `，網頁更新 ${r.pageAge}` : ''}）`;
      }));
    }
  }
  return `${lines.join('\n')}\n`;
}
