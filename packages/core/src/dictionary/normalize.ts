// 菜名與字典詞彙的比對鍵：全形轉半形、去空白、英文轉小寫。
// 資料庫的 private.normalize_term 是同一套規則，兩邊要一起改。
export function normalizeTerm(value: string): string {
  return value.normalize('NFKC').replace(/\s+/g, '').toLowerCase();
}

/** 字典裡重複的說法：同一個名稱或別名（正規化後）出現在兩個以上沒淘汰的項目 */
export function findSharedTerms(
  items: { id: string; name: string; aliases: string[]; deprecated?: boolean }[],
): [string, string[]][] {
  const owners = new Map<string, string[]>();
  for (const item of items.filter((i) => !i.deprecated)) {
    for (const term of new Set([item.name, ...item.aliases].map(normalizeTerm))) {
      owners.set(term, [...(owners.get(term) ?? []), item.id]);
    }
  }
  return [...owners].filter(([, ids]) => ids.length > 1);
}
