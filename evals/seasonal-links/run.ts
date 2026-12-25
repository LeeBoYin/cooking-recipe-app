// 延伸閱讀試跑：每樣食材真的叫一次 Claude 和網路搜尋，看找到的文章有沒有幫助、實際花多少。
// 怎麼跑、金鑰怎麼帶、大概花多少，見同資料夾的 README.md。
//
// 金鑰只從環境變數讀，不寫進任何檔案、不印出來。
// 花費的保護：不自動重試；叫 API 失敗就停，不跑剩下的；花到 STOP_USD 就不再跑下一樣。
import Anthropic from 'npm:@anthropic-ai/sdk@1.5.0';
import { badRequestDetail } from '../../supabase/functions/_shared/ai/claude.ts';
import { buildLinksRequest, type LinksRequest, type LinksResponse, type LinksTurn, runLinksTurn } from '../../supabase/functions/background-jobs/seasonal-links.ts';
import { buildItemReport, type ItemReport, summarize, toMarkdown, TRIAL_ITEMS, trialContext } from './report.ts';

const STOP_USD = 1.5;
const OUT_DIR = '.local/seasonal-links';

const apiKey = Deno.env.get('ANTHROPIC_API_KEY')?.trim();
if (!apiKey) {
  console.error('請先設定環境變數 ANTHROPIC_API_KEY（只在這一次指令裡帶，做法見 evals/seasonal-links/README.md）。');
  Deno.exit(1);
}
const names = Deno.args.length > 0 ? [...new Set(Deno.args)] : TRIAL_ITEMS;
const unknown = names.filter((n) => !TRIAL_ITEMS.includes(n));
if (unknown.length > 0) {
  console.error(`只能跑這幾樣：${TRIAL_ITEMS.join('、')}（不認得：${unknown.join('、')}）`);
  Deno.exit(1);
}

const client = new Anthropic({ apiKey, maxRetries: 0, timeout: 180_000 });
const send = async (req: LinksRequest) => (await client.messages.create(req as never)) as unknown as LinksResponse;

// 只留狀態碼、錯誤類型與訊息的前 300 字；不留請求與標頭
function describe(e: unknown): string {
  if (!(e instanceof Anthropic.APIError)) return '不明的錯誤';
  const { type, message } = badRequestDetail(e);
  return `${e.status ?? '連不上或逾時'} ${type}：${message}`;
}

const startedAt = new Date();
const stamp = startedAt.toLocaleString('sv-SE', { timeZone: 'Asia/Taipei' }).replace(' ', '-').replaceAll(':', ''); // 2026-12-25-093000
await Deno.mkdir(OUT_DIR, { recursive: true });
const items: ItemReport[] = [];

// 每跑完一樣就存，中途停掉也留得住已經花錢拿到的結果
async function save() {
  const json = JSON.stringify({ startedAt: startedAt.toISOString(), summary: summarize(items), items }, null, 2);
  const markdown = toMarkdown(items, startedAt.toLocaleString('zh-TW', { timeZone: 'Asia/Taipei' }));
  if ((json + markdown).includes(apiKey!)) throw new Error('結果裡出現金鑰，不存檔');
  await Deno.writeTextFile(`${OUT_DIR}/${stamp}.json`, json);
  await Deno.writeTextFile(`${OUT_DIR}/${stamp}.md`, markdown);
}

for (const name of names) {
  if (summarize(items).total >= STOP_USD) {
    console.log(`已經花到 US$${STOP_USD}，不跑剩下的。`);
    break;
  }
  const ctx = trialContext(name)!;
  const began = Date.now();
  let turn: LinksTurn | null = null;
  let error: string | undefined;
  try {
    turn = await runLinksTurn(send, buildLinksRequest(ctx), (t) => (turn = t));
  } catch (e) {
    error = describe(e);
  }
  const item = buildItemReport(ctx, turn, Math.round((Date.now() - began) / 1000), error);
  items.push(item);
  await save();
  const result = item.status === 'ok' ? `${item.links.length} 篇` : item.error ?? `沒有可用的答案（${item.stopReason}）`;
  console.log(`${name}：${result}，搜尋 ${item.searches} 次，${item.seconds} 秒，US$${item.costUsd.toFixed(4)}`);
  if (error) {
    console.log('叫 API 失敗，先停下來，不跑剩下的。');
    break;
  }
}

const sum = summarize(items);
console.log(`\n這次共 US$${sum.total.toFixed(4)}；平均一樣 US$${sum.perItem.toFixed(4)}，一個月 12 樣約 US$${sum.perMonth.toFixed(2)}`);
console.log(`報告：${await Deno.realPath(`${OUT_DIR}/${stamp}.md`)}`);
if (items.some((i) => i.status !== 'ok') || items.length < names.length) Deno.exit(1);
