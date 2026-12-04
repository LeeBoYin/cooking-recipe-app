import { describe, expect, it } from 'vitest';
import { TRACK_EVENT_NAMES } from '@zhusha/core';

// 資料庫的產品事件白名單（private.product_event_names）要包含 packages/core 的每一個事件。
// 每支 migration 重新定義函式時都是整份取代，容易漏掉別支加的事件，所以拿檔名最後面的那一支和事件清單比對。
const migrations = import.meta.glob('../../../../supabase/migrations/*.sql', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

function latestWhitelist(): string[] {
  const files = Object.keys(migrations).sort();
  for (const f of files.reverse()) {
    const sql = migrations[f] ?? '';
    const at = sql.lastIndexOf('function private.product_event_names()');
    if (at < 0) continue;
    const m = /select array\[(.*?)\]/s.exec(sql.slice(at));
    return [...(m?.[1] ?? '').matchAll(/'([^']+)'/g)].map((x) => x[1] as string);
  }
  return [];
}

describe('產品事件白名單', () => {
  const db = latestWhitelist();
  it('讀得到最後一版白名單', () => {
    expect(db.length).toBeGreaterThan(0);
  });
  it('packages/core 的每個事件都在資料庫的白名單裡', () => {
    expect(TRACK_EVENT_NAMES.filter((n) => !db.includes(n))).toEqual([]);
  });
  it('白名單沒有多的、沒有重複', () => {
    expect(db.filter((n) => !(TRACK_EVENT_NAMES as string[]).includes(n))).toEqual([]);
    expect(new Set(db).size).toBe(db.length);
  });
});
