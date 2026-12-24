// 菜名與字典詞彙的比對鍵：全形轉半形、去空白、英文轉小寫。
// 資料庫的 private.normalize_term 是同一套規則，兩邊要一起改。
export function normalizeTerm(value: string): string {
  return value.normalize('NFKC').replace(/\s+/g, '').toLowerCase();
}

/** 再折疊常見的異體字（蕃／番、臺／台、裏／裡、豆乾／豆干），找「其實是同一個說法」用；資料庫的比對不折疊 */
export function foldTerm(value: string): string {
  return normalizeTerm(value).replace(/蕃/g, '番').replace(/臺/g, '台').replace(/裏/g, '裡').replace(/豆乾/g, '豆干');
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
