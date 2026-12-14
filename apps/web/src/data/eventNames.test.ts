import { describe, expect, it } from 'vitest';
import { TRACK_EVENT_NAMES, TRACK_EVENTS } from '@zhusha/core';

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

// 資料表 product_events 的 props CHECK 也要裝得下每個事件：超過上限時，`track_events` 整批寫不進去，
// 同一批的其他事件一起丟掉。拿最後一版限制和事件清單比對。
function latestPropsLimits(): { maxProperties: number; maxLength: number } {
  const files = Object.keys(migrations).sort();
  for (const f of files.reverse()) {
    const found = [...(migrations[f] ?? '').matchAll(/(?:create table public\.product_events \(|add constraint product_events_props_check)[\s\S]*?"maxLength":\s*(\d+)[\s\S]*?"maxProperties":\s*(\d+)/g)].at(-1);
    if (found) return { maxLength: Number(found[1]), maxProperties: Number(found[2]) };
  }
  return { maxLength: 0, maxProperties: 0 };
}

describe('產品事件屬性的資料庫限制', () => {
  const limits = latestPropsLimits();
  const events = Object.entries(TRACK_EVENTS as Record<string, Record<string, { kind: string; values?: readonly string[] }>>);
  it('讀得到最後一版限制', () => {
    expect(limits.maxProperties).toBeGreaterThan(0);
    expect(limits.maxLength).toBeGreaterThan(0);
  });
  it('每個事件的屬性加上 schemaVersion 不超過欄位數上限', () => {
    const over = events.map(([name, spec]) => [name, Object.keys(spec).length + 1] as const).filter(([, n]) => n > limits.maxProperties);
    expect(over).toEqual([]);
  });
  it('每個列舉值不超過字串長度上限', () => {
    const over = events.flatMap(([name, spec]) =>
      Object.entries(spec).flatMap(([key, s]) => (s.values ?? []).filter((v) => v.length > limits.maxLength).map((v) => `${name}.${key}=${v}`)),
    );
    expect(over).toEqual([]);
  });
});
