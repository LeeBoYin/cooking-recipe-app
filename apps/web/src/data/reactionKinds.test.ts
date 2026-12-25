import { describe, expect, it } from 'vitest';
import { REACTION_KINDS } from '@zhusha/core';

// 資料表 reactions 的 kind 檢查要和 packages/core 的代碼完全一樣：漏加的那個反應會按不上去。
// 拿檔名最後面、有定義這個檢查的那一支 migration 來比。
const migrations = import.meta.glob('../../../../supabase/migrations/*.sql', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

function latestKinds(): string[] {
  for (const f of Object.keys(migrations).sort().reverse()) {
    const found = [...(migrations[f] ?? '').matchAll(/(?:create table public\.reactions \(|add constraint reactions_kind_check)[\s\S]*?kind in \(([^)]*)\)/g)].at(-1);
    if (found) return [...(found[1] ?? '').matchAll(/'([^']+)'/g)].map((x) => x[1] as string);
  }
  return [];
}

describe('反應代碼', () => {
  it('資料庫的檢查和 REACTION_KINDS 一樣', () => {
    expect(latestKinds().sort()).toEqual([...REACTION_KINDS].sort());
  });
});
