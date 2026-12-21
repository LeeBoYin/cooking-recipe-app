// 編輯畫面裡每張照片的調整（濾鏡、強度、裁切的位置）與調色頁的動作：複製、貼上、全部套用與復原。
// 純函式，方便測試。畫面存的是沒整理過的 EditDraft：選了「原圖」也記得強度，換回其他濾鏡時強度還在；
// 要存的 edit 再用 toEdit 整理（什麼都沒改就是 null）。
import type { PhotoEdit, PhotoFilter } from '../data/cooks.ts';
import { DEFAULT_STRENGTH, normalizeEdit, type EditCrop } from './photoEdit.ts';

export type Look = { filter: PhotoFilter; strength: number };
export type EditDraft = Look & { crop?: EditCrop };
export type Drafts = Readonly<Record<string, EditDraft>>;

export const NO_LOOK: Look = { filter: 'original', strength: DEFAULT_STRENGTH };

export const draftOf = (edit: PhotoEdit | null | undefined): EditDraft => {
  const e = normalizeEdit(edit);
  return e ? { filter: e.filter, strength: e.strength, ...(e.crop ? { crop: e.crop } : {}) } : { ...NO_LOOK };
};

export const toEdit = (d: EditDraft | undefined): PhotoEdit | null =>
  d ? normalizeEdit({ schemaVersion: 1, filter: d.filter, strength: d.strength, crop: d.crop }) : null;

// 「原圖」與「自動」沒有風格，拉桿沒有作用
export const hasStrength = (filter: PhotoFilter): boolean => filter !== 'original' && filter !== 'auto';

export const lookOf = ({ filter, strength }: EditDraft): Look => ({ filter, strength });

// 只換這張照片的濾鏡與強度，裁切不動。拿最新的 drafts 算（連續的事件不能用 render 時的 state）
export function setLook(drafts: Drafts, id: string, look: Partial<Look>): Drafts {
  const prev = drafts[id] ?? { ...NO_LOOK };
  return { ...drafts, [id]: { ...prev, ...look } };
}

export const setCrop = (drafts: Drafts, id: string, crop: EditCrop | undefined): Drafts => {
  const { crop: _old, ...rest } = drafts[id] ?? { ...NO_LOOK };
  return { ...drafts, [id]: crop ? { ...rest, crop } : rest };
};

// 全部套用：每一張都換成這個濾鏡與強度；prev 給復原用（只記濾鏡與強度，裁切不在內）
export function applyToAll(drafts: Drafts, ids: readonly string[], look: Look): { next: Drafts; prev: Record<string, Look> } {
  const next: Record<string, EditDraft> = { ...drafts };
  const prev: Record<string, Look> = {};
  for (const id of ids) {
    const d = drafts[id] ?? { ...NO_LOOK };
    prev[id] = lookOf(d);
    next[id] = { ...d, ...look };
  }
  return { next, prev };
}

// 復原那一次的全部套用：只把濾鏡與強度放回去，之後改的裁切與沒在名單裡的照片不動
export function undoApplyToAll(drafts: Drafts, prev: Readonly<Record<string, Look>>): Drafts {
  const next: Record<string, EditDraft> = { ...drafts };
  for (const [id, look] of Object.entries(prev)) next[id] = { ...(drafts[id] ?? { ...NO_LOOK }), ...look };
  return next;
}
