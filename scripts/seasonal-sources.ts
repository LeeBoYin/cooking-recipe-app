// 一次性的整理程式：抓台灣官方的當季資料與日曆，整理成每個月的盛產蔬果、海鮮與節氣節日，給月卡與台灣日曆字典當參考。
// App 執行時不會用到這支程式，也不會連這些網站。
//
// 來源
// - 蔬果的產地：農業部農糧署「農產品產地產期查詢」https://www.afa.gov.tw/cht/index.php?code=list&ids=1103
//   每個月、每個品項在哪些縣市鄉鎮盛產（約 65 種主要作物）。用來寫產地，不用來判斷市場上多不多。
// - 蔬果的市場：農業部農糧署「農產品批發市場交易行情站」價量走勢 https://amis.afa.gov.tw/veg/VegChartProdTransPriceVolumeTrend.aspx
//   （和農業部資料開放平臺的「農產品交易行情」是同一份資料）全部批發市場、每個細項品種每個月的交易量與平均價格，
//   只算國產（名稱有「進口」的不算）、不算醃製品。數百種，葉菜也有；同一種菜的品種分開算（綠竹筍、桂竹筍）。
// - 海鮮：農業部漁業署「漁產品批發市場交易行情站」中長期行情 https://efish.fa.gov.tw/efish/statistics/trendchart.htm
//   全部批發市場、每個品種每個月的交易量（公斤）與平均價格（元／公斤），取好幾年平均。
//   蔬果的市場與海鮮都一樣：交易量明顯比平常多、價格比平常低的月份，當成盛產的參考。
// - 日曆：交通部中央氣象署「日曆資料」https://data.gov.tw/dataset/157677 的節氣發生日期及時刻、國農曆日期對照，
//   以及行政院人事行政總處「政府行政機關辦公日曆表」https://data.gov.tw/dataset/14718 的放假日。
//   農曆節日（尾牙、元宵、中秋…）每年的國曆日期都不同，由農曆對照表算出。
//
// 用法
//   node scripts/seasonal-sources.ts             全部都抓
//   node scripts/seasonal-sources.ts produce     只抓蔬果的產地
//   node scripts/seasonal-sources.ts market      只抓蔬果的市場行情
//   node scripts/seasonal-sources.ts seafood     只抓海鮮
//   node scripts/seasonal-sources.ts calendar    只抓日曆
//   加 --refresh 不用暫存、全部重新下載
//
// 輸出（都在 .local/seasonal/，不進儲存庫）
//   raw/        下載下來的原始回應，重跑時直接用
//   produce.json、market.json、seafood.json、calendar.json   整理過的資料
//   report.md   依月份列出的盛產名單（多年平均，每年都差不多），人工挑選前看這份
//   calendar.md 每一年每個月的節氣、農曆節日、放假日（每年不同）
//
// 這份結果只是草稿：要再挑出台灣人常買、在家會煮的品項，人工審過，才寫進台灣日曆的字典檔。

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { inflateRawSync } from 'node:zlib';

const OUT = join(import.meta.dirname, '..', '.local', 'seasonal');
const RAW = join(OUT, 'raw');
const DELAY_MS = 800; // 每次請求之間停一下，不要對政府網站造成負擔
const UA = 'Mozilla/5.0 (seasonal-sources one-off script)';

// 海鮮取這幾年（民國年）的平均：一年可能受天氣影響，多年才看得出季節
const SEAFOOD_YEARS = { from: 110, to: 114 };
// 一年平均交易量低於這個（公斤）的品種不列，太少見
const SEAFOOD_MIN_KG_PER_YEAR = 100_000;
// 某個月的交易量是全年月平均的幾倍以上，算「量多」
const PEAK_WEIGHT_INDEX = 1.15;
// 某個月的價格是全年月平均的幾倍以下，算「便宜」
const CHEAP_PRICE_INDEX = 0.95;
// 蔬果一年裡有幾個月以上都列為盛產，當成「幾乎全年都有」
const PRODUCE_YEAR_ROUND_MONTHS = 10;
// 蔬果的市場行情取的年份和海鮮一樣；一年平均交易量低於這個（公斤）的菜不列
const MARKET_MIN_KG_PER_YEAR = 200_000;
// 品種的交易量至少是整種菜的幾分之一，才單獨列出這個品種
const MARKET_VARIETY_MIN_SHARE = 0.1;

const args = process.argv.slice(2);
const refresh = args.includes('--refresh');
const only = args.find((a) => !a.startsWith('--'));

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// 下載一個網址，結果存在 raw/，重跑時直接讀
async function fetchText(url: string): Promise<string> {
  const key = createHash('sha1').update(url).digest('hex').slice(0, 16);
  const file = join(RAW, `${key}.txt`);
  if (!refresh && existsSync(file)) return readFile(file, 'utf8');
  let lastError: unknown;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      await sleep(DELAY_MS * attempt);
      const res = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(30_000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const text = await res.text();
      await writeFile(file, text);
      return text;
    } catch (e) {
      lastError = e;
    }
  }
  throw new Error(`下載失敗：${url}：${String(lastError)}`);
}

// 下載二進位的檔案（ODS、可能是 Big5 的 CSV），用 key 暫存；check 不通過就重試
async function fetchBytes(key: string, download: () => Promise<Uint8Array>, check: (b: Uint8Array) => boolean): Promise<Uint8Array> {
  const file = join(RAW, `${createHash('sha1').update(key).digest('hex').slice(0, 16)}.bin`);
  if (!refresh && existsSync(file)) return new Uint8Array(await readFile(file));
  let lastError: unknown;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      await sleep(DELAY_MS * attempt);
      const bytes = await download();
      if (!check(bytes)) throw new Error('回應的格式不對');
      await writeFile(file, bytes);
      return bytes;
    } catch (e) {
      lastError = e;
    }
  }
  throw new Error(`下載失敗：${key}：${String(lastError)}`);
}

// UTF-8 讀不了就當 Big5（舊的政府 CSV）
function decodeText(bytes: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes).replace(/^\uFEFF/, '');
  } catch {
    return new TextDecoder('big5').decode(bytes);
  }
}

// 從 zip（ODS 就是 zip）拿出一個檔案
function unzipEntry(zip: Uint8Array, name: string): string | null {
  const v = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  let eocd = -1;
  for (let i = zip.length - 22; i >= 0; i--) {
    if (v.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return null;
  const count = v.getUint16(eocd + 10, true);
  let p = v.getUint32(eocd + 16, true);
  for (let n = 0; n < count; n++) {
    const method = v.getUint16(p + 10, true);
    const size = v.getUint32(p + 20, true);
    const nameLen = v.getUint16(p + 28, true);
    const extraLen = v.getUint16(p + 30, true);
    const commentLen = v.getUint16(p + 32, true);
    const local = v.getUint32(p + 42, true);
    const entry = new TextDecoder().decode(zip.subarray(p + 46, p + 46 + nameLen));
    if (entry === name) {
      const start = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
      const data = zip.subarray(start, start + size);
      return new TextDecoder().decode(method === 8 ? inflateRawSync(data) : data);
    }
    p += 46 + nameLen + extraLen + commentLen;
  }
  return null;
}

const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

// 某一年某一月的交易量與均價
interface MonthPoint {
  year: string;
  month: number;
  kg: number;
  price: number | null;
}

// 多年的每月交易量，算成 1–12 月的平均與季節
interface Seasonality {
  kgPerYear: number; // 每年平均交易量
  years: number; // 有資料的年數
  // 1–12 月：多年平均的交易量（公斤）、價格（元／公斤），以及和全年月平均相比的倍數
  byMonth: { month: number; kg: number; price: number | null; weightIndex: number; priceIndex: number | null }[];
  peakMonths: number[]; // 量多
  cheapMonths: number[]; // 便宜
  strength: number; // 量最多的月是量最少的月的幾倍，越大季節感越明顯
}

function seasonality(points: MonthPoint[]): Seasonality | null {
  const perMonth = new Map<number, { kg: number[]; price: number[] }>();
  const years = new Set<string>();
  for (const p of points) {
    if (!Number.isFinite(p.kg)) continue;
    years.add(p.year);
    const slot = perMonth.get(p.month) ?? { kg: [], price: [] };
    slot.kg.push(p.kg);
    if (p.price !== null && Number.isFinite(p.price) && p.price > 0) slot.price.push(p.price);
    perMonth.set(p.month, slot);
  }
  if (years.size === 0) return null;
  // 某年某月沒有交易，當成 0 公斤，才不會把冷門月份的平均算高
  const kgs = Array.from({ length: 12 }, (_, i) => (perMonth.get(i + 1)?.kg.reduce((a, b) => a + b, 0) ?? 0) / years.size);
  const meanKg = avg(kgs);
  const prices = Array.from({ length: 12 }, (_, i) => {
    const ps = perMonth.get(i + 1)?.price ?? [];
    return ps.length ? avg(ps) : null;
  });
  const meanPrice = avg(prices.filter((p): p is number => p !== null));
  const byMonth = kgs.map((kg, i) => ({
    month: i + 1,
    kg: Math.round(kg),
    price: prices[i] === null ? null : Math.round(prices[i]! * 10) / 10,
    weightIndex: meanKg ? Math.round((kg / meanKg) * 100) / 100 : 0,
    priceIndex: prices[i] === null || !meanPrice ? null : Math.round((prices[i]! / meanPrice) * 100) / 100,
  }));
  const minKg = Math.min(...kgs);
  return {
    kgPerYear: Math.round(meanKg * 12),
    years: years.size,
    byMonth,
    peakMonths: byMonth.filter((b) => b.weightIndex >= PEAK_WEIGHT_INDEX).map((b) => b.month),
    cheapMonths: byMonth.filter((b) => b.priceIndex !== null && b.priceIndex <= CHEAP_PRICE_INDEX).map((b) => b.month),
    strength: minKg > 0 ? Math.round((Math.max(...kgs) / minKg) * 10) / 10 : Infinity,
  };
}

function decodeEntities(s: string): string {
  return s
    .replace(/&nbsp;|&emsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&');
}

const cellText = (html: string) => decodeEntities(html.replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim();

// ───────────────────────── 蔬果（農糧署） ─────────────────────────

const PRODUCE_TYPES = [
  { type: 1, kind: 'fruit', label: '水果' },
  { type: 2, kind: 'vegetable', label: '蔬菜' },
] as const;

type ProduceKind = (typeof PRODUCE_TYPES)[number]['kind'];

interface ProduceRow {
  kind: ProduceKind;
  month: number;
  name: string; // 農產品
  variety: string; // 品種名稱
  county: string;
  district: string;
}

function parseProducePage(html: string): string[][] {
  const start = html.indexOf('table-a-products');
  if (start < 0) return [];
  const end = html.indexOf('</table>', start);
  const table = html.slice(start, end);
  const rows: string[][] = [];
  for (const tr of table.match(/<tr[\s\S]*?<\/tr>/g) ?? []) {
    const cells = [...tr.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((m) => cellText(m[1]));
    if (cells.length >= 6) rows.push(cells);
  }
  return rows;
}

async function collectProduce(): Promise<ProduceRow[]> {
  const out: ProduceRow[] = [];
  for (const t of PRODUCE_TYPES) {
    for (let month = 1; month <= 12; month++) {
      const seen = new Set<string>();
      let added = 0;
      // 分頁的連結只露出一段，所以一頁一頁往後抓，直到沒有新的列
      for (let page = 1; page <= 80; page++) {
        const url = `https://www.afa.gov.tw/cht/index.php?code=list&ids=1103&mod_code=search&type=${t.type}&period=${month}&page=${page}`;
        const rows = parseProducePage(await fetchText(url));
        let fresh = 0;
        for (const [, name, variety, county, district, monthCell] of rows) {
          const key = [name, variety, county, district].join('|');
          if (seen.has(key)) continue;
          seen.add(key);
          fresh++;
          if (monthCell && monthCell !== `${month}月`) console.warn(`  注意：${t.label} ${month} 月的頁面出現「${monthCell}」：${name}`);
          out.push({ kind: t.kind, month, name, variety, county, district });
        }
        added += fresh;
        if (fresh === 0) break;
      }
      console.log(`蔬果：${t.label} ${month} 月 ${added} 列`);
    }
  }
  return out;
}

interface ProduceItem {
  kind: ProduceKind;
  name: string;
  varieties: string[];
  months: number[]; // 列為盛產的月份
  yearRound: boolean;
  byMonth: Record<number, { districts: number; counties: string[] }>;
}

function summarizeProduce(rows: ProduceRow[]): ProduceItem[] {
  const map = new Map<string, ProduceRow[]>();
  for (const r of rows) {
    const k = `${r.kind}|${r.name}`;
    map.set(k, [...(map.get(k) ?? []), r]);
  }
  const items: ProduceItem[] = [];
  for (const list of map.values()) {
    const byMonth: ProduceItem['byMonth'] = {};
    for (let m = 1; m <= 12; m++) {
      const inMonth = list.filter((r) => r.month === m);
      if (inMonth.length === 0) continue;
      byMonth[m] = {
        districts: new Set(inMonth.map((r) => `${r.county}${r.district}`)).size,
        counties: [...new Set(inMonth.map((r) => r.county))],
      };
    }
    const months = Object.keys(byMonth).map(Number).sort((a, b) => a - b);
    items.push({
      kind: list[0].kind,
      name: list[0].name,
      varieties: [...new Set(list.map((r) => r.variety).filter(Boolean))],
      months,
      yearRound: months.length >= PRODUCE_YEAR_ROUND_MONTHS,
      byMonth,
    });
  }
  return items.sort((a, b) => a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name, 'zh-Hant'));
}

// ───────────────────────── 海鮮（漁業署） ─────────────────────────

// 品種代號的第一碼：1 養殖、2 海魚、3 冷凍、4 蝦蟹、5 貝類、6 加工品
const SEAFOOD_GROUPS: Record<string, string> = { '1': '養殖魚', '2': '海魚', '4': '蝦蟹', '5': '貝類', '6': '加工品' };

interface Species {
  pid: string;
  name: string;
  group: string;
}

// 品種清單從行情走勢圖頁面讀，不寫死；冷凍（3 開頭或名稱有「凍」）不算當季
async function listSpecies(): Promise<Species[]> {
  const html = await fetchText('https://efish.fa.gov.tw/efish/statistics/trendchart.htm');
  const list: Species[] = [];
  for (const m of html.matchAll(/<input[^>]*name="fishopt"[^>]*value="(\d+)"[^>]*>\s*([^<]+)/g)) {
    const pid = m[1];
    const name = decodeEntities(m[2]).trim();
    const group = SEAFOOD_GROUPS[pid[0]];
    if (!group || /凍|待訂|待定|其他/.test(name)) continue;
    list.push({ pid, name, group });
  }
  return list;
}

interface TrendPoint {
  date: string; // 「112.1」
  weight: string;
  price: string;
}

type SeafoodItem = Species & Seasonality;

async function fetchSpecies(s: Species): Promise<SeafoodItem | null> {
  // 這個端點的 dateStrt 是結束日、dateStrl 是開始日（反過來放會查不到）
  const q = new URLSearchParams({
    dateStrt: `${SEAFOOD_YEARS.to}.12.31`,
    dateStrl: `${SEAFOOD_YEARS.from}.1.1`,
    mid: '',
    mtType: '-1', // 全部消費地與生產地批發市場
    dType: '1', // 月
    mType: '0', // 單一品種
    pid: s.pid,
    skind: '',
    bkind: '',
    ctype: 'tw',
    kw: '',
  });
  const text = await fetchText(`https://efish.fa.gov.tw/efish/statistics/svc/trendchartdraw.htm?${q}`);
  let json: { data?: Record<string, TrendPoint[]>[] };
  try {
    json = JSON.parse(text);
  } catch {
    console.warn(`  海鮮：${s.name}（${s.pid}）回應不是 JSON，略過`);
    return null;
  }
  const points: MonthPoint[] = [];
  for (const p of (json.data ?? []).flatMap((y) => Object.values(y).flat())) {
    const [year, m] = p.date.split('.');
    if (!m || p.weight === 'null') continue;
    points.push({ year, month: Number(m), kg: Number(p.weight), price: Number(p.price) });
  }
  const s2 = seasonality(points);
  return s2 ? { ...s, ...s2 } : null;
}

async function collectSeafood(): Promise<SeafoodItem[]> {
  const species = await listSpecies();
  console.log(`海鮮：${species.length} 個品種（不含冷凍與「其他」）`);
  const out: SeafoodItem[] = [];
  for (const [i, s] of species.entries()) {
    const item = await fetchSpecies(s);
    if (item) out.push(item);
    if ((i + 1) % 25 === 0) console.log(`  海鮮：${i + 1}/${species.length}`);
  }
  return out;
}

// ───────────────────────── 蔬果的市場行情（農糧署行情站） ─────────────────────────

const AMIS = 'https://amis.afa.gov.tw';
const MARKET_KINDS = [
  { kind: 'vegetable', label: '蔬菜', page: '/veg/VegChartProdTransPriceVolumeTrend.aspx', selector: '/Selector/VegProductSelector2.aspx' },
  { kind: 'fruit', label: '水果', page: '/fruit/FruitChartProdTransPriceVolumeTrend.aspx', selector: '/Selector/FruitProductSelector.aspx' },
] as const;
type MarketKind = (typeof MARKET_KINDS)[number]['kind'];
// 蔬菜代號的第一碼：F 花果菜、L 葉菜、M 菇菌、S 根莖菜（O 醃製不算當季）
const VEG_CATEGORIES: Record<string, string> = { F: '花果菜', L: '葉菜', M: '菇菌', S: '根莖菜' };

interface MarketCode {
  kind: MarketKind;
  code: string; // 細項代號，例如 LA1
  item: string; // 哪一種菜，例如「甘藍」
  variety: string; // 品種，例如「初秋」；沒有就是空字串
  category: string; // 蔬菜的分類；水果是空字串
}

// 細項代號從選擇器頁面讀（預設就是細項），不寫死
async function listMarketCodes(k: (typeof MARKET_KINDS)[number]): Promise<MarketCode[]> {
  const html = await fetchText(AMIS + k.selector);
  const list = html.match(/<select[^>]*id="lstProduct"[^>]*>([\s\S]*?)<\/select>/)?.[1] ?? '';
  const out: MarketCode[] = [];
  for (const m of list.matchAll(/<option[^>]*value="([^"]*)"[^>]*>([^<]*)/g)) {
    const code = m[1];
    const [, item = '', ...rest] = cellText(m[2]).split(' ');
    if (rest.includes('進口') || item.startsWith('其他')) continue;
    const category = k.kind === 'vegetable' ? VEG_CATEGORIES[code[0]] : '';
    if (category === undefined) continue;
    out.push({ kind: k.kind, code, item, variety: rest.filter((w) => w !== '其他').join(' '), category });
  }
  return out;
}

// ASP.NET 表單：先讀一次頁面拿到隱藏欄位與 cookie，之後的查詢都用同一份
interface AspForm {
  fields: Record<string, string>;
  cookie: string;
}
const aspForms = new Map<string, AspForm>();

async function aspForm(url: string, renew = false): Promise<AspForm> {
  const cached = aspForms.get(url);
  if (cached && !renew) return cached;
  const res = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(30_000) });
  const html = await res.text();
  const fields: Record<string, string> = {};
  for (const m of html.matchAll(/<input type="hidden" name="([^"]+)" id="[^"]*" value="([^"]*)"/g)) fields[m[1]] = decodeEntities(m[2]);
  const cookie = res.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
  const form = { fields, cookie };
  aspForms.set(url, form);
  return form;
}

// 這個頁面查詢的第一個月一定不會出現在結果裡，所以從前一年的 12 月開始查
const MARKET_FROM = `${SEAFOOD_YEARS.from - 1}/12/01`;
const MARKET_TO = `${SEAFOOD_YEARS.to}/12/31`;

async function fetchMarketPoints(k: (typeof MARKET_KINDS)[number], c: MarketCode): Promise<MonthPoint[]> {
  const url = AMIS + k.page;
  const P = 'ctl00$contentPlaceHolder$';
  let renew = false;
  const ods = await fetchBytes(
    `amis:${c.kind}:${c.code}:${MARKET_FROM}-${MARKET_TO}`,
    async () => {
      const form = await aspForm(url, renew);
      renew = true; // 失敗重試時重新讀一次頁面
      const body = new URLSearchParams({
        ...form.fields,
        [`${P}ucDatePeriod$rblDatePeriod`]: 'M', // 月
        [`${P}ucSolarLunar$radlSolarLunar`]: 'S', // 國曆
        [`${P}txtSTransDate`]: MARKET_FROM,
        [`${P}txtETransDate`]: MARKET_TO,
        [`${P}txtMarket`]: '全部市場',
        [`${P}hfldMarketNo`]: 'ALL',
        [`${P}txtProduct`]: c.code,
        [`${P}hfldProductNo`]: c.code,
        [`${P}hfldProductType`]: 'S', // 細項
        [`${P}rdoPriceVolume`]: '3', // 平均價與交易量
        [`${P}rdoUnit`]: '1', // 公斤
        [`${P}txtTitle`]: 'x',
        [`${P}btnOds`]: '下載資料(ods)',
      });
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'User-Agent': UA, 'Content-Type': 'application/x-www-form-urlencoded', Cookie: form.cookie },
        body,
        signal: AbortSignal.timeout(60_000),
      });
      return new Uint8Array(await res.arrayBuffer());
    },
    (b) => b[0] === 0x50 && b[1] === 0x4b, // zip 的開頭「PK」
  );
  const xml = unzipEntry(ods, 'content.xml') ?? '';
  const points: MonthPoint[] = [];
  for (const row of xml.matchAll(/<table:table-row[^>]*>([\s\S]*?)<\/table:table-row>/g)) {
    const cells = [...row[1].matchAll(/<table:table-cell[^>]*?(?:\/>|>([\s\S]*?)<\/table:table-cell>)/g)].map((m) => cellText(m[1] ?? ''));
    const date = cells[0]?.match(/^(\d+)年(\d+)月$/);
    if (!date) continue;
    const year = Number(date[1]);
    if (year < SEAFOOD_YEARS.from || year > SEAFOOD_YEARS.to) continue;
    points.push({ year: String(year), month: Number(date[2]), kg: Number(cells[2]), price: cells[1] ? Number(cells[1]) : null });
  }
  return points;
}

interface MarketVariety extends Seasonality {
  code: string;
  variety: string;
}

interface MarketItem extends Seasonality {
  kind: MarketKind;
  item: string;
  category: string;
  varieties: MarketVariety[]; // 交易量夠多、值得單獨看的品種
}

// 好幾個品種加起來：交易量相加，價格照交易量加權
function mergePoints(lists: MonthPoint[][]): MonthPoint[] {
  const sum = new Map<string, { year: string; month: number; kg: number; value: number; priced: number }>();
  for (const p of lists.flat()) {
    if (!Number.isFinite(p.kg)) continue;
    const key = `${p.year}-${p.month}`;
    const s = sum.get(key) ?? { year: p.year, month: p.month, kg: 0, value: 0, priced: 0 };
    s.kg += p.kg;
    if (p.price !== null && Number.isFinite(p.price) && p.price > 0) {
      s.value += p.price * p.kg;
      s.priced += p.kg;
    }
    sum.set(key, s);
  }
  return [...sum.values()].map((s) => ({ year: s.year, month: s.month, kg: s.kg, price: s.priced ? s.value / s.priced : null }));
}

async function collectMarket(): Promise<MarketItem[]> {
  const out: MarketItem[] = [];
  for (const k of MARKET_KINDS) {
    const codes = await listMarketCodes(k);
    console.log(`${k.label}行情：${codes.length} 個國產細項`);
    const byItem = new Map<string, { codes: MarketCode[]; points: MonthPoint[][] }>();
    for (const [i, c] of codes.entries()) {
      const points = await fetchMarketPoints(k, c);
      const slot = byItem.get(c.item) ?? { codes: [], points: [] };
      slot.codes.push(c);
      slot.points.push(points);
      byItem.set(c.item, slot);
      if ((i + 1) % 25 === 0) console.log(`  ${k.label}行情：${i + 1}/${codes.length}`);
    }
    for (const [item, slot] of byItem) {
      const total = seasonality(mergePoints(slot.points));
      if (!total) continue;
      const varieties: MarketVariety[] = [];
      if (slot.codes.length > 1) {
        for (const [i, c] of slot.codes.entries()) {
          const v = c.variety ? seasonality(slot.points[i]) : null;
          if (v && v.kgPerYear >= total.kgPerYear * MARKET_VARIETY_MIN_SHARE) varieties.push({ code: c.code, variety: c.variety, ...v });
        }
      }
      out.push({ kind: k.kind, item, category: slot.codes[0].category, ...total, varieties });
    }
  }
  return out;
}

// ───────────────────────── 日曆（氣象署、人事行政總處） ─────────────────────────

const CWA_SOLAR_TERMS = 'https://cwaopendata.s3.ap-northeast-1.amazonaws.com/Astronomy/A-A0087-003.csv';
const CWA_LUNAR = 'https://cwaopendata.s3.ap-northeast-1.amazonaws.com/Astronomy/A-A0087-001.csv';
const DGPA_DATASET = 'https://data.gov.tw/dataset/14718';

// 和下廚有關的農曆節日（農曆月、日；除夕另外算）
const LUNAR_FESTIVALS = [
  { name: '春節', month: 1, day: 1 },
  { name: '元宵', month: 1, day: 15 },
  { name: '頭牙', month: 2, day: 2 },
  { name: '端午', month: 5, day: 5 },
  { name: '七夕', month: 7, day: 7 },
  { name: '中元', month: 7, day: 15 },
  { name: '中秋', month: 8, day: 15 },
  { name: '重陽', month: 9, day: 9 },
  { name: '臘八', month: 12, day: 8 },
  { name: '尾牙', month: 12, day: 16 },
];

interface CalendarDay {
  date: string; // 2026-01-05
  name: string;
}
interface CalendarMonth {
  solarTerms: (CalendarDay & { time: string })[]; // 節氣的發生時刻（台灣時間）
  festivals: (CalendarDay & { lunar: string })[]; // 農曆節日，以及母親節、父親節
  holidays: CalendarDay[]; // 放假的節日（含補假）
  longWeekends: { from: string; to: string; days: number; names: string[] }[]; // 連續放假三天以上
}
type Calendar = Record<string, Record<string, CalendarMonth>>; // 年 → 月 → 內容

const csvRows = (text: string) =>
  text
    .split(/\r?\n/)
    .slice(1)
    .filter((l) => l.trim())
    .map((l) => l.split(',').map((c) => c.trim()));

// 辦公日曆每一年一個檔案，下載網址從資料集頁面讀；同一年有好幾版時取最後上傳的
async function dgpaCsvUrl(rocYear: number): Promise<string | null> {
  const html = await fetchText(DGPA_DATASET);
  const urls = [...html.matchAll(/https:\/\/www\.dgpa\.gov\.tw\/FileConversion\?filename=[^"'<>\s]+/g)].map((m) => decodeEntities(m[0]));
  const name = (u: string) => {
    const n = new URL(u).searchParams.get('name') ?? '';
    return n;
  };
  const candidates = [...new Set(urls)].filter((u) => name(u).startsWith(`${rocYear}`) && !name(u).includes('Google'));
  candidates.sort((a, b) => (new URL(a).searchParams.get('filename') ?? '').localeCompare(new URL(b).searchParams.get('filename') ?? ''));
  return candidates.at(-1) ?? null;
}

function nthWeekday(year: number, month: number, weekday: number, n: number): string {
  const first = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  const day = 1 + ((weekday - first + 7) % 7) + (n - 1) * 7;
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

async function collectCalendar(): Promise<Calendar> {
  const cal: Calendar = {};
  const slot = (date: string): CalendarMonth => {
    const [y, m] = date.split('-');
    cal[y] ??= {};
    return (cal[y][String(Number(m))] ??= { solarTerms: [], festivals: [], holidays: [], longWeekends: [] });
  };

  // 節氣：氣象署只發布今年起的幾年，這幾年就是要整理的年份
  const terms = csvRows(await fetchText(CWA_SOLAR_TERMS)).filter(([, name]) => name && name !== '-');
  for (const [date, name, time] of terms) slot(date).solarTerms.push({ date, name, time });
  const years = [...new Set(terms.map(([d]) => Number(d.slice(0, 4))))].sort();
  console.log(`日曆：節氣 ${terms.length} 個（${years.join('、')} 年）`);

  // 農曆節日：農曆對照表的閏月寫成「閏6」，不算節日
  const lunar = csvRows(await fetchText(CWA_LUNAR)).filter(([d]) => years.includes(Number(d.slice(0, 4))));
  for (const [i, [date, , , lm, ld]] of lunar.entries()) {
    const hit = LUNAR_FESTIVALS.find((f) => String(f.month) === lm && String(f.day) === ld);
    if (hit) slot(date).festivals.push({ date, name: hit.name, lunar: `農曆 ${lm}/${ld}` });
    if (lunar[i + 1]?.[3] === '1' && lunar[i + 1]?.[4] === '1') slot(date).festivals.push({ date, name: '除夕', lunar: `農曆 ${lm}/${ld}` });
  }
  for (const y of years) {
    slot(`${y}-05-01`).festivals.push({ date: nthWeekday(y, 5, 0, 2), name: '母親節', lunar: '' });
    slot(`${y}-08-01`).festivals.push({ date: `${y}-08-08`, name: '父親節', lunar: '' });
  }

  // 放假日：「是否放假」2 是放假；備註有寫的是節日或補假
  for (const y of years) {
    const url = await dgpaCsvUrl(y - 1911);
    if (!url) {
      console.log(`日曆：${y} 年（民國 ${y - 1911} 年）的辦公日曆還沒發布`);
      continue;
    }
    const text = decodeText(await fetchBytes(url, async () => new Uint8Array(await (await fetch(url, { headers: { 'User-Agent': UA } })).arrayBuffer()), (b) => b.length > 1000));
    const days = csvRows(text).map(([d, , off, note = '']) => ({ date: `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`, off: off === '2', note }));
    for (const d of days) if (d.off && d.note) slot(d.date).holidays.push({ date: d.date, name: d.note });
    for (let i = 0; i < days.length; ) {
      if (!days[i].off) {
        i++;
        continue;
      }
      let j = i;
      while (j + 1 < days.length && days[j + 1].off) j++;
      const run = days.slice(i, j + 1);
      if (run.length >= 3) {
        slot(run[0].date).longWeekends.push({ from: run[0].date, to: run.at(-1)!.date, days: run.length, names: [...new Set(run.map((d) => d.note).filter(Boolean))] });
      }
      i = j + 1;
    }
  }
  for (const months of Object.values(cal)) for (const m of Object.values(months)) m.festivals.sort((a, b) => a.date.localeCompare(b.date));
  return cal;
}

// ───────────────────────── 報告 ─────────────────────────

const monthName = (m: number) => `${m} 月`;
// 有幾個月幾乎沒交易時，倍數會大到沒有意義，封頂顯示
const fmtStrength = (n: number) => (!Number.isFinite(n) ? '有幾個月沒交易' : n > 50 ? '×50 以上（有幾個月幾乎沒交易）' : `×${n}`);

function produceSection(items: ProduceItem[], month: number): string[] {
  const lines: string[] = [];
  for (const t of PRODUCE_TYPES) {
    const here = items.filter((i) => i.kind === t.kind && i.byMonth[month]);
    const seasonal = here
      .filter((i) => !i.yearRound)
      .sort((a, b) => b.byMonth[month].districts - a.byMonth[month].districts);
    const yearRound = here.filter((i) => i.yearRound);
    const prev = month === 1 ? 12 : month - 1;
    lines.push(`**${t.label}**（有季節的 ${seasonal.length} 項，依盛產的鄉鎮數排序）`);
    lines.push('');
    for (const i of seasonal) {
      const fresh = i.byMonth[prev] ? '' : '　🆕 這個月開始';
      const counties = i.byMonth[month].counties.slice(0, 4).join('、');
      lines.push(`- ${i.name}：${i.byMonth[month].districts} 個鄉鎮（${counties}）；盛產月份 ${i.months.join('、')}${fresh}`);
    }
    if (yearRound.length) lines.push(`- 幾乎全年都有（不建議寫進月卡）：${yearRound.map((i) => i.name).join('、')}`);
    lines.push('');
  }
  return lines;
}

function seafoodSection(items: SeafoodItem[], month: number): string[] {
  const here = items
    .filter((i) => i.kgPerYear >= SEAFOOD_MIN_KG_PER_YEAR && i.peakMonths.includes(month))
    .sort((a, b) => b.byMonth[month - 1].weightIndex - a.byMonth[month - 1].weightIndex);
  const lines = [`**海鮮**（這個月交易量 ≥ 平常的 ${PEAK_WEIGHT_INDEX} 倍，一年至少 ${SEAFOOD_MIN_KG_PER_YEAR / 1000} 公噸；${here.length} 種）`, ''];
  for (const i of here) {
    const b = i.byMonth[month - 1];
    const cheap = i.cheapMonths.includes(month) ? '　💰 比平常便宜' : '';
    const price = b.priceIndex === null ? '' : `，價格 ×${b.priceIndex}`;
    lines.push(`- ${i.name}（${i.group}）：量 ×${b.weightIndex}${price}；量多的月份 ${i.peakMonths.join('、')}；季節感 ${fmtStrength(i.strength)}${cheap}`);
  }
  lines.push('');
  return lines;
}

const peakNow = (s: Seasonality, month: number) => s.peakMonths.includes(month);
const startsNow = (s: Seasonality, month: number) => peakNow(s, month) && !peakNow(s, month === 1 ? 12 : month - 1);

function marketSection(items: MarketItem[], month: number): string[] {
  const lines: string[] = [];
  for (const k of MARKET_KINDS) {
    // 整種菜這個月量多，或其中某個品種這個月量多（綠竹筍與桂竹筍的季節不同）
    const here = items
      .filter((i) => i.kind === k.kind && i.kgPerYear >= MARKET_MIN_KG_PER_YEAR)
      .map((i) => ({ i, varieties: i.varieties.filter((v) => peakNow(v, month)) }))
      .filter(({ i, varieties }) => peakNow(i, month) || varieties.length)
      .sort((a, b) => b.i.byMonth[month - 1].weightIndex - a.i.byMonth[month - 1].weightIndex);
    lines.push(`**${k.label}的市場**（這個月交易量 ≥ 平常的 ${PEAK_WEIGHT_INDEX} 倍；${here.length} 種）`, '');
    for (const { i, varieties } of here) {
      const b = i.byMonth[month - 1];
      const price = b.priceIndex === null ? '' : `，價格 ×${b.priceIndex}`;
      const tags = [startsNow(i, month) ? '🆕 這個月開始' : '', i.cheapMonths.includes(month) ? '💰 比平常便宜' : ''].filter(Boolean).join(' ');
      const cat = i.category ? `（${i.category}）` : '';
      const v = varieties.length ? `；這個月量多的品種：${varieties.map((x) => `${x.variety} ×${x.byMonth[month - 1].weightIndex}`).join('、')}` : '';
      lines.push(`- ${i.item}${cat}：量 ×${b.weightIndex}${price}；量多的月份 ${i.peakMonths.join('、') || '（整體不明顯）'}；季節感 ${fmtStrength(i.strength)}${v}${tags ? `　${tags}` : ''}`);
    }
    lines.push('');
  }
  return lines;
}

function buildReport(produce: ProduceItem[] | null, market: MarketItem[] | null, seafood: SeafoodItem[] | null): string {
  const lines = [
    '# 台灣每月的盛產蔬果與海鮮（草稿）',
    '',
    '由 `scripts/seasonal-sources.ts` 產生，只是參考。要再挑出台灣人常買、在家會煮的品項，人工審過才用。每年不同的節氣、節日、放假日在 `calendar.md`。',
    '',
    '- 蔬果的產地：農業部農糧署「農產品產地產期查詢」，只有約 65 種主要作物。「產地盛產」不等於市場上特別多：幾乎全年都有的另外列出。',
    `- 蔬果的市場：農業部農糧署「農產品批發市場交易行情站」，全部批發市場、只算國產，民國 ${SEAFOOD_YEARS.from}–${SEAFOOD_YEARS.to} 年的月平均；一年至少 ${MARKET_MIN_KG_PER_YEAR / 1000} 公噸。品名是批發市場的正式名稱（甘藍＝高麗菜、包心白＝大白菜、蕹菜＝空心菜、甘薯葉＝地瓜葉、萵苣菜含 A 菜）。`,
    `- 海鮮：農業部漁業署「漁產品批發市場交易行情站」，全部批發市場，民國 ${SEAFOOD_YEARS.from}–${SEAFOOD_YEARS.to} 年的月平均。養殖魚與進口品的季節感通常不明顯。`,
    '- 「量 ×1.4」是這個月的交易量為全年月平均的 1.4 倍；「季節感」是量最多的月除以量最少的月。1、2 月有過年前的大採購與休市，交易量會失真。',
    '',
  ];
  for (let m = 1; m <= 12; m++) {
    lines.push(`## ${monthName(m)}`, '');
    if (market) lines.push(...marketSection(market, m));
    if (produce) lines.push(...produceSection(produce, m));
    if (seafood) lines.push(...seafoodSection(seafood, m));
  }
  return lines.join('\n');
}

const WEEKDAYS = '日一二三四五六';
const fmtDate = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}（${WEEKDAYS[new Date(`${d}T00:00:00Z`).getUTCDay()]}）`;

function buildCalendarReport(cal: Calendar): string {
  const lines = [
    '# 台灣每個月的節氣、節日與放假日（草稿）',
    '',
    '由 `scripts/seasonal-sources.ts` 產生。節氣與農曆來自中央氣象署「日曆資料」，放假日來自行政院人事行政總處「政府行政機關辦公日曆表」。節氣的時刻是台灣時間。',
    '',
  ];
  for (const [year, months] of Object.entries(cal)) {
    lines.push(`## ${year} 年`, '');
    for (let m = 1; m <= 12; m++) {
      const c = months[String(m)];
      if (!c) continue;
      lines.push(`### ${year} 年 ${m} 月`, '');
      if (c.solarTerms.length) lines.push(`- 節氣：${c.solarTerms.map((t) => `${t.name} ${fmtDate(t.date)} ${t.time}`).join('、')}`);
      if (c.festivals.length) lines.push(`- 節日：${c.festivals.map((f) => `${f.name} ${fmtDate(f.date)}${f.lunar ? `（${f.lunar}）` : ''}`).join('、')}`);
      if (c.holidays.length) lines.push(`- 放假：${c.holidays.map((h) => `${h.name} ${fmtDate(h.date)}`).join('、')}`);
      for (const w of c.longWeekends) lines.push(`- 連假：${fmtDate(w.from)}～${fmtDate(w.to)} ${w.days} 天${w.names.length ? `（${w.names.join('、')}）` : ''}`);
      lines.push('');
    }
  }
  return lines.join('\n');
}

// ───────────────────────── 主程式 ─────────────────────────

async function readJson<T>(file: string): Promise<T | null> {
  return existsSync(file) ? (JSON.parse(await readFile(file, 'utf8')) as T) : null;
}

await mkdir(RAW, { recursive: true });
const produceFile = join(OUT, 'produce.json');
const seafoodFile = join(OUT, 'seafood.json');
const marketFile = join(OUT, 'market.json');
const calendarFile = join(OUT, 'calendar.json');

let produce = await readJson<ProduceItem[]>(produceFile);
let market = await readJson<MarketItem[]>(marketFile);
let seafood = await readJson<SeafoodItem[]>(seafoodFile);

if (!only || only === 'produce') {
  produce = summarizeProduce(await collectProduce());
  await writeFile(produceFile, JSON.stringify(produce, null, 2));
  console.log(`蔬果：整理成 ${produce.length} 個品項 → ${produceFile}`);
}
if (!only || only === 'seafood') {
  seafood = await collectSeafood();
  await writeFile(seafoodFile, JSON.stringify(seafood, null, 2));
  console.log(`海鮮：整理成 ${seafood.length} 個品種 → ${seafoodFile}`);
}
if (!only || only === 'market') {
  market = await collectMarket();
  await writeFile(marketFile, JSON.stringify(market, null, 2));
  console.log(`蔬果行情：整理成 ${market.length} 種 → ${marketFile}`);
}
if (!only || only === 'calendar') {
  const calendar = await collectCalendar();
  await writeFile(calendarFile, JSON.stringify(calendar, null, 2));
  const calendarReport = join(OUT, 'calendar.md');
  await writeFile(calendarReport, buildCalendarReport(calendar));
  console.log(`日曆 → ${calendarFile}、${calendarReport}`);
}

if (only !== 'calendar') {
  const reportFile = join(OUT, 'report.md');
  await writeFile(reportFile, buildReport(produce, market, seafood));
  console.log(`報告 → ${reportFile}`);
}
