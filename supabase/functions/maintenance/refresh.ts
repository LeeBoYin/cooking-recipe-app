// 一次性重抓已經存在的祖先（16 第六節 refresh_ancestors）：一次處理一頁，回傳下一頁從哪裡開始，
// 呼叫端一直叫到 next_after 是 null。每一筆之間停一下，不要短時間內一直打同一個平台。
// 回傳只有數字與 id，不含網址與標題。

export interface RefreshRow {
  id: string;
  key: string;
  url: string;
}

export interface RefreshPageDeps {
  list(after: string | null, limit: number): Promise<RefreshRow[]>;
  // 回這次抓到的程度；網址解析不了回 null
  refresh(row: RefreshRow): Promise<'ok' | 'partial' | 'failed' | null>;
  sleep(ms: number): Promise<void>;
}

export interface RefreshPageResult {
  processed: number;
  ok: number;
  partial: number;
  failed: number;
  skipped: number;
  next_after: string | null;
}

export const REFRESH_PAGE_LIMIT = 20;
export const REFRESH_GAP_MS = 1000;

export async function refreshPage(deps: RefreshPageDeps, after: string | null, limit = REFRESH_PAGE_LIMIT): Promise<RefreshPageResult> {
  const rows = await deps.list(after, limit);
  const result: RefreshPageResult = { processed: 0, ok: 0, partial: 0, failed: 0, skipped: 0, next_after: null };
  for (const [i, row] of rows.entries()) {
    if (i > 0) await deps.sleep(REFRESH_GAP_MS);
    let status: Awaited<ReturnType<RefreshPageDeps['refresh']>>;
    try {
      status = await deps.refresh(row);
    } catch {
      status = 'failed'; // 一筆出錯不影響其他筆
    }
    result.processed += 1;
    if (status === null) result.skipped += 1;
    else result[status] += 1;
  }
  // 拿滿一頁才可能還有下一頁
  result.next_after = rows.length === limit ? rows[rows.length - 1]!.id : null;
  return result;
}
