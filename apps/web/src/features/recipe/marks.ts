// 改過的地方（M1d）：大廚新增或改過的欄位、食材、步驟，以及改之前的內容（純函式，方便測試）。
// 只存在編輯頁，不存進資料庫；作者自己編輯過那一項、或按了儲存就拿掉。
import type { EditorForm } from './model.ts';

export type MarkField = 'title' | 'story' | 'tips' | 'servings';
export type MarkKey = MarkField | `ingredient:${string}` | `step:${string}`;
// before：大廚改之前的內容；null＝原本沒有（大廚加的）
export type ChefMark = { before: string | null };
export type ChefMarks = ReadonlyMap<MarkKey, ChefMark>;

const FIELDS: readonly MarkField[] = ['title', 'story', 'tips', 'servings'];

export const NO_MARKS: ChefMarks = new Map();

export function isMarkField(key: string): key is MarkField {
  return (FIELDS as readonly string[]).includes(key);
}

// 表單裡每一處可以標記的內容（食材、步驟用 id 認，拖拉排序不算改）
function valuesOf(form: EditorForm): Map<MarkKey, string> {
  const out = new Map<MarkKey, string>(FIELDS.map((f) => [f, String(form[f]).trim()]));
  for (const i of form.ingredients) out.set(`ingredient:${i.id}`, i.text.trim());
  for (const s of form.steps) out.set(`step:${s.id}`, s.text.trim());
  return out;
}

// 大廚把 prev 改成 next：改到的地方加上標記。
// 同一處改了好幾次，「原本」一直是第一次改之前的內容；改回原本的樣子就拿掉標記。
export function markChefChanges(marks: ChefMarks, prev: EditorForm, next: EditorForm): ChefMarks {
  const before = valuesOf(prev);
  const out = new Map(marks);
  for (const [key, value] of valuesOf(next)) {
    const old = before.get(key) ?? '';
    if (value === old) continue;
    const original = out.has(key) ? out.get(key)!.before : old || null;
    if (value === (original ?? '')) out.delete(key);
    else out.set(key, { before: original });
  }
  return out;
}

export function unmark(marks: ChefMarks, keys: readonly MarkKey[]): ChefMarks {
  if (!keys.some((k) => marks.has(k))) return marks;
  const out = new Map(marks);
  for (const k of keys) out.delete(k);
  return out;
}
