import { assert, assertEquals } from 'jsr:@std/assert@1';
import type { LinksTurn } from '../../supabase/functions/background-jobs/seasonal-links.ts';
import { buildItemReport, summarize, toMarkdown, TRIAL_ITEMS, trialContext } from './report.ts';

const PICKED = 'https://www.agriharvest.tw/archives/1';
const OTHER = 'https://example.com/other';
const turn = (over: Partial<LinksTurn> = {}): LinksTurn => ({
  stopReason: 'end_turn', model: 'claude-sonnet-5-5', searches: 1, requests: 1,
  usage: { inputTokens: 20_000, outputTokens: 500, cacheReadTokens: 0, cacheWriteTokens: 0 },
  blocks: [
    { type: 'server_tool_use', name: 'web_search', input: { query: '軟絲 挑選' } },
    {
      type: 'web_search_tool_result', content: [
        { type: 'web_search_result', url: PICKED, title: '軟絲[圖] - 農傳媒', encrypted_content: '密文' },
        { type: 'web_search_result', url: OTHER, title: '別的', encrypted_content: '密文' },
      ],
    },
    { type: 'text', text: JSON.stringify({ schemaVersion: 1, urls: [PICKED, 'https://agriharvest.tw/made-up'] }) },
  ],
  ...over,
});

Deno.test('試跑的 5 樣都是 1 月當季的', () => {
  assertEquals(TRIAL_ITEMS.length, 5);
  for (const n of TRIAL_ITEMS) assert(trialContext(n), n);
  assert(trialContext('高麗菜')!.aliases.includes('甘藍'));
  assertEquals(trialContext('沒有這個'), null);
});

Deno.test('報告：選到的、沒選的、丟掉的、不在名單上的、費用', () => {
  const item = buildItemReport(trialContext('軟絲')!, turn(), 8);
  assertEquals([item.status, item.links.length, item.rejected[0].reason], ['ok', 1, 'not_in_results']);
  assertEquals([item.notPicked.map((r) => r.url), item.offList], [[OTHER], [OTHER]]);
  assertEquals(Number(item.costUsd.toFixed(6)), 0.055);
  const text = toMarkdown([item], '今天');
  assert(text.includes(`[軟絲 圖](<${PICKED}>)（農傳媒）`) && text.includes('不在搜尋結果裡') && text.includes('軟絲 挑選'));
  assert(!JSON.stringify(item).includes('密文'));
});

Deno.test('失敗的：截斷還是算錢；API 失敗不算進平均', () => {
  const ctx = trialContext('軟絲')!;
  const cut = buildItemReport(ctx, turn({ stopReason: 'max_tokens' }), 8);
  assertEquals([cut.status, cut.links.length, cut.notPicked.length], ['no_answer', 0, 2]);
  const down = buildItemReport(ctx, null, 1, '529 overloaded_error');
  assertEquals([down.status, down.costUsd], ['api_error', 0]);
  const sum = summarize([cut, down]);
  assertEquals([sum.counted, Number(sum.perItem.toFixed(4)), Number(sum.perMonth.toFixed(4))], [1, 0.055, 0.66]);
  assert(toMarkdown([cut, down], '今天').includes('529 overloaded_error'));
});
