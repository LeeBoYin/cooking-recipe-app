// 食材頁用的純邏輯：字典查詢、搜尋。不碰網路與畫面。
import ingredientsData from '../data/ingredients.json' with { type: 'json' };
import type { Ingredient } from './types.ts';

const ingredients = ingredientsData as Ingredient[];

const byId = new Map(ingredients.map((i) => [i.id, i]));

export function getIngredient(id: string | null | undefined): Ingredient | undefined {
  return id ? byId.get(id) : undefined;
}

// 在名稱與別名裡找（不分大小寫）。名稱完全相同的排最前面，其次是開頭相同，最後是包含
export function searchIngredients(query: string, limit = 8): Ingredient[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const scored: { item: Ingredient; score: number }[] = [];
  for (const item of ingredients) {
    if (item.deprecated) continue;
    const names = [...Object.values(item.name), ...Object.values(item.aliases).flat()].map((n) => n.toLowerCase());
    let score = -1;
    for (const n of names) {
      if (n === q) score = Math.max(score, 3);
      else if (n.startsWith(q)) score = Math.max(score, 2);
      else if (n.includes(q)) score = Math.max(score, 1);
    }
    if (score > 0) scored.push({ item, score });
  }
  return scored.sort((a, b) => b.score - a.score).slice(0, limit).map((s) => s.item);
}

// 新手引導 ⑦ 的「醬料櫃」：放在調味料櫃的食材（醬料、油、鹽糖、香料），照字典順序
export function seasoningIngredientIds(): string[] {
  return ingredients.filter((i) => !i.deprecated && i.defaultStorage === 'seasoning').map((i) => i.id);
}
