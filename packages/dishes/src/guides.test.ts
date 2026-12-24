// 食材介紹的一致性檢查（07 第四節〈食材的介紹〉）。照片檔本身在 apps/web 的測試檢查。
import { describe, expect, it } from 'vitest';
import { calendar, ingredientGuides } from './index.ts';

const TEXT_FIELDS = ['about', 'season', 'pick', 'store', 'use'] as const;
const itemNames = new Set(calendar.items.map((i) => i.name));

describe('食材的介紹', () => {
  it('每份都對得到當季食材，而且不重複', () => {
    for (const g of ingredientGuides) expect(itemNames.has(g.name), g.name).toBe(true);
    expect(new Set(ingredientGuides.map((g) => g.name)).size).toBe(ingredientGuides.length);
  });

  it('每一樣當季食材都有介紹', () => {
    const written = new Set(ingredientGuides.map((g) => g.name));
    expect([...itemNames].filter((name) => !written.has(name))).toEqual([]);
  });

  it('照片 0～2 張，有照片時第一張是市場的樣子', () => {
    for (const g of ingredientGuides) {
      expect(g.photos.length, g.name).toBeLessThanOrEqual(2);
      if (g.photos.length > 0) expect(g.photos[0]?.kind, g.name).toBe('market');
    }
  });

  it('授權欄位都有', () => {
    for (const g of ingredientGuides) {
      for (const p of g.photos) {
        expect(p.alt.trim(), p.file).not.toBe('');
        expect(p.credit.trim(), p.file).not.toBe('');
        expect(['CC0', 'PD', 'CC BY', 'CC BY-SA', 'OGDL', 'own'], p.file).toContain(p.license);
        if (p.license !== 'own') {
          expect(p.licenseUrl, p.file).toMatch(/^https?:\/\//);
          expect(p.sourceUrl, p.file).toMatch(/^https?:\/\//);
        }
      }
    }
  });

  it('五段文字各 80 字以內', () => {
    for (const g of ingredientGuides) {
      for (const field of TEXT_FIELDS) {
        expect(g[field].trim(), `${g.name}.${field}`).not.toBe('');
        expect([...g[field]].length, `${g.name}.${field}`).toBeLessThanOrEqual(80);
      }
    }
  });

  it('可以做成 2～6 個，每個 10 字以內', () => {
    for (const g of ingredientGuides) {
      expect(g.makes.length, g.name).toBeGreaterThanOrEqual(2);
      expect(g.makes.length, g.name).toBeLessThanOrEqual(6);
      expect(new Set(g.makes).size, g.name).toBe(g.makes.length);
      for (const m of g.makes) expect([...m].length, `${g.name}：${m}`).toBeLessThanOrEqual(10);
    }
  });

  it('有附查過的資料', () => {
    for (const g of ingredientGuides) {
      expect(g.references.length, g.name).toBeGreaterThan(0);
      for (const url of g.references) expect(url, g.name).toMatch(/^https?:\/\//);
    }
  });
});
