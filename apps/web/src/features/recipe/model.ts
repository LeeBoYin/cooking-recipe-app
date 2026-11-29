// 編輯頁的資料模型（純函式，方便測試）：資料庫的一篇食譜 ⇄ 編輯中的表單 ⇄ 要送出的變更。
import { buildIngredientIndex, difficultyOverall, newId, parseIngredientLineNamed, type DifficultyValues } from '@zhusha/core';
import { ingredients as dictionaryIngredients, getIngredient, MAX_ITEM_NAME_LENGTH, type ExistingItem } from '@zhusha/ingredients';
import type { Highlight, RecipeDifficulty, RecipeIngredient, RecipeSource, RecipeStep, RecipeVisibility } from '@zhusha/shared-types';
import type { Photo } from '../../data/photos.ts';
import { recipeLimits, type Recipe, type RecipePatch, type RecipePhotoInput } from '../../data/recipes.ts';
import { todayIn } from '../pantry/dates.ts';

// 固定的七個選項（不能自訂）
export const HIGHLIGHTS: readonly Highlight[] = [
  'first_time',
  'hosted_friends',
  'improved',
  'family_favorite',
  'festive',
  'make_again',
  'funny_flop',
];

// 容錯：資料裡出現不認得的代碼（之後新增的選項、舊版 App 遇到新版資料）就略過，不報錯
export function knownHighlights(values: readonly string[] | null | undefined): Highlight[] {
  return (values ?? []).filter((v): v is Highlight => (HIGHLIGHTS as readonly string[]).includes(v));
}

// 使用者內容的長度上限（和 app_config.text_limits 的預設一致；資料庫是最後一道檢查）
export const textLimits = { title: 80, story: 2000, tips: 1000, step: 500 } as const;

// 超過上限幾個字（沒超過是 0），給畫面顯示「還要刪幾字」。用字元數（不是 UTF-16 長度）和資料庫一致
export function overBy(text: string, limit: number): number {
  return Math.max(0, [...text].length - limit);
}

export type EditorPhoto = {
  id: string;
  width: number;
  height: number;
  takenAt?: string;
  // 已經在資料庫裡的照片才有；剛選的照片用本機預覽
  thumbPath?: string;
  storagePath?: string;
};
export type EditorStep = { id: string; text: string; photo?: EditorPhoto };
export type EditorIngredient = { id: string; text: string };

// 難易度：source 是 author（作者動過拉桿，AI 不再覆寫）或 ai（大廚估的）；estimatedFrom 只有 AI 估的才有
export type EditorDifficulty = { values: DifficultyValues; source: 'author' | 'ai'; estimatedFrom?: 'recipe' | 'text' };

export type EditorForm = {
  title: string;
  story: string;
  photos: EditorPhoto[]; // 上方的照片，第一張是封面
  servings: number;
  // 份量還是預設值（新的一篇，作者沒動過、也不是帶進來的）：用說的時當作還沒填。只在編輯器裡，不存進資料庫
  servingsIsDefault: boolean;
  ingredients: EditorIngredient[];
  steps: EditorStep[];
  tips: string;
  highlights: Highlight[];
  difficulty: EditorDifficulty | null; // 還沒有難易度就是 null
  visibility: RecipeVisibility;
  source: RecipeSource | null; // 從網址匯入的來源；其他食譜是 null
  // 作者自己選的「做的日期」（時間點）；null 是沒改過，跟著照片的拍攝日或建立的日子走
  cookedAt: string | null;
};

export const DEFAULT_SERVINGS = 2;

// 新食譜預先帶入的內容（從收藏的點子「做了，記錄一篇」進來）：大廚展開好的食材與步驟，已經依偏好轉成編輯頁的文字
// servingsIsDefault：帶進來的內容沒有份量（匯入的網頁沒寫），servings 只是預設值
export type EditorDraft = { servings: number; servingsIsDefault?: boolean; ingredients: EditorIngredient[]; steps: { id: string; text: string }[]; tips: string };

// 新食譜的起點：空白表單加上菜名與帶入的內容
export function startingForm(servings: number | undefined, title: string | undefined, draft: EditorDraft | undefined, source: RecipeSource | null = null): EditorForm {
  return {
    ...emptyForm(servings),
    title: title ?? '',
    source,
    ...(draft ? { servings: draft.servings, servingsIsDefault: draft.servingsIsDefault ?? false, ingredients: draft.ingredients, steps: draft.steps, tips: draft.tips } : {}),
  };
}

export function emptyForm(servings = DEFAULT_SERVINGS): EditorForm {
  return {
    title: '',
    story: '',
    photos: [],
    servings,
    servingsIsDefault: true,
    ingredients: [],
    steps: [],
    tips: '',
    highlights: [],
    difficulty: null,
    visibility: 'friends',
    source: null,
    cookedAt: null,
  };
}

function toEditorPhoto(p: Photo): EditorPhoto {
  return {
    id: p.id,
    width: p.width,
    height: p.height,
    ...(p.taken_at ? { takenAt: p.taken_at } : {}),
    thumbPath: p.thumb_path,
    storagePath: p.storage_path,
  };
}

function editorDifficulty(d: unknown): EditorDifficulty | null {
  const x = d as Partial<RecipeDifficulty> | null;
  if (!x || typeof x !== 'object') return null;
  const values = {
    ingredients: x.ingredients,
    equipment: x.equipment,
    time: x.time,
    technique: x.technique,
    failure_risk: x.failure_risk,
  };
  if (!Object.values(values).every((v) => typeof v === 'number')) return null;
  return {
    values: values as DifficultyValues,
    source: x.source === 'ai' ? 'ai' : 'author',
    ...(x.source === 'ai' && x.estimated_from ? { estimatedFrom: x.estimated_from } : {}),
  };
}

export function formFromRecipe(recipe: Recipe, photos: Photo[]): EditorForm {
  const steps = (recipe.steps as RecipeStep[]).slice().sort((a, b) => a.order - b.order);
  const ownPhotos = photos.filter((p) => p.owner_type === 'recipe').map(toEditorPhoto);
  return {
    title: recipe.title ?? '',
    story: recipe.story ?? '',
    photos: ownPhotos,
    servings: recipe.servings ?? DEFAULT_SERVINGS,
    servingsIsDefault: false, // 存過的草稿重開之後，一律算填過
    ingredients: (recipe.ingredients as RecipeIngredient[]).map((i) => ({ id: i.id, text: i.raw_text })),
    steps: steps.map((s) => {
      const photo = photos.find((p) => p.owner_type === 'recipe_step' && p.owner_id === s.id);
      return { id: s.id, text: s.text, ...(photo ? { photo: toEditorPhoto(photo) } : {}) };
    }),
    tips: recipe.tips ?? '',
    highlights: knownHighlights(recipe.highlights),
    difficulty: editorDifficulty(recipe.difficulty),
    visibility: recipe.visibility as RecipeVisibility,
    source: (recipe.source as RecipeSource | null) ?? null,
    cookedAt: chosenCookedAt(recipe, ownPhotos),
  };
}

// ---- 做的日期 ----
// 存進 cooked_at（時間點），cooked_on 由資料庫依廚房時區算。作者沒改過時依序用：照片的拍攝時間、建立時間

const sameInstant = (a: string, b: string) => new Date(a).getTime() === new Date(b).getTime();

// 照片順序裡第一張讀得到拍攝時間的；相機時間不準、寫成未來的不算
export function photoTakenAt(photos: EditorPhoto[], now = new Date()): string | undefined {
  return photos.find((p) => p.takenAt && new Date(p.takenAt).getTime() <= now.getTime())?.takenAt;
}

// 資料庫裡的 cooked_at 是不是作者自己選的：和自動帶的兩種值都不一樣才算
function chosenCookedAt(recipe: Recipe, photos: EditorPhoto[]): string | null {
  const saved = recipe.cooked_at;
  if (!saved) return null;
  const auto = [photoTakenAt(photos), recipe.created_at];
  return auto.some((a) => a && sameInstant(a, saved)) ? null : saved;
}

// 這次存檔要不要送 cooked_at：回傳要送的值，不用改回 undefined。
// photos 只放已經傳完的；recipe 是 null（還沒建立）而且沒有照片時間時先不送，建立之後才知道建立時間
export function cookedAtToSave(chosen: string | null, photos: EditorPhoto[], recipe: Recipe | null, now = new Date()): string | undefined {
  const next = chosen ?? photoTakenAt(photos, now) ?? recipe?.created_at;
  if (!next) return undefined;
  return recipe?.cooked_at && sameInstant(next, recipe.cooked_at) ? undefined : next;
}

// 畫面上顯示的日期（廚房時區的 YYYY-MM-DD）
export function cookedDateOf(form: EditorForm, createdAt: string | undefined, timeZone: string, now = new Date()): string {
  const at = form.cookedAt ?? photoTakenAt(form.photos, now) ?? createdAt;
  return todayIn(timeZone, at ? new Date(at) : now);
}

// 廚房時區裡某一天的中午，作者選日期時存這個時間點；選今天而中午還沒到，就用現在
export function noonIn(date: string, timeZone: string, now = new Date()): string {
  const target = Date.parse(`${date}T12:00:00Z`);
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric',
  }).formatToParts(new Date(target));
  const get = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((p) => p.type === type)?.value);
  const wall = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'));
  const noon = target - (wall - target);
  return new Date(Math.min(noon, now.getTime())).toISOString();
}

export function newStep(): EditorStep {
  return { id: newId(), text: '' };
}
export function newIngredient(): EditorIngredient {
  return { id: newId(), text: '' };
}

// 食材字典的比對索引（第一次存檔時才建）
let ingredientIndex: ReturnType<typeof buildIngredientIndex> | null = null;

// 一列食材原文 → 要送出的食材：原文照存，另外附上手機解析好的 name（拆出來的食材名字，食材正規化的對應與回填用）、
// ingredient_id、amount、amount_max、unit（資料庫會再檢查，不合格的欄位清空）；解析不出來的欄位不放
export function toIngredient(id: string, text: string): RecipeIngredient {
  ingredientIndex ??= buildIngredientIndex(dictionaryIngredients);
  const parsed = parseIngredientLineNamed(text, ingredientIndex);
  return {
    id,
    raw_text: text,
    ...(parsed.name !== '' && [...parsed.name].length <= 60 ? { name: parsed.name } : {}),
    ...(parsed.ingredientId ? { ingredient_id: parsed.ingredientId } : {}),
    ...(parsed.amount !== undefined ? { amount: parsed.amount } : {}),
    ...(parsed.amountMax !== undefined ? { amount_max: parsed.amountMax } : {}),
    ...(parsed.unit ? { unit: parsed.unit } : {}),
    optional: false,
  };
}

// 食譜的一列食材 → 購物清單的一項：只要名字，不要數量。拆不出名字才用原文
export function shoppingItemOf(ingredient: RecipeIngredient): ExistingItem {
  const name = ingredient.name || toIngredient(ingredient.id, ingredient.raw_text).name || ingredient.raw_text.trim();
  return {
    raw_name: [...name].slice(0, MAX_ITEM_NAME_LENGTH).join('').trim(),
    ingredient_id: getIngredient(ingredient.ingredient_id)?.id ?? null,
  };
}

// 表單 → save_recipe 的欄位（全部欄位；比較變更時兩邊都轉成這個形狀）
export function toFields(form: EditorForm): RecipePatch {
  const text = (s: string) => (s.trim() === '' ? null : s);
  return {
    title: text(form.title.trim()),
    story: text(form.story),
    servings: form.servings,
    ingredients: form.ingredients
      .filter((i) => i.text.trim() !== '')
      .map((i): RecipeIngredient => toIngredient(i.id, i.text.trim())),
    steps: form.steps.map((s, order): RecipeStep => ({ id: s.id, order, text: s.text })),
    tips: text(form.tips),
    highlights: form.highlights,
    difficulty: form.difficulty
      ? { ...form.difficulty.values, source: form.difficulty.source, ...(form.difficulty.source === 'ai' && form.difficulty.estimatedFrom ? { estimated_from: form.difficulty.estimatedFrom } : {}) }
      : null,
    visibility: form.visibility,
    source: form.source,
  };
}

// 和上次存的比，只送有改的欄位（save_recipe 只送有改的欄位）
export function buildPatch(saved: EditorForm, current: EditorForm): RecipePatch {
  const a = toFields(saved) as Record<string, unknown>;
  const b = toFields(current) as Record<string, unknown>;
  const patch: Record<string, unknown> = {};
  for (const key of Object.keys(b)) {
    if (JSON.stringify(a[key]) !== JSON.stringify(b[key])) patch[key] = b[key];
  }
  return patch as RecipePatch;
}

// 這次存檔要送的欄位。資料庫還沒有份量時一定送：沒按過加減鈕的預設份量和「上次存的」比不出差異，但畫面上看得到
export function patchToSave(saved: EditorForm, current: EditorForm, recipe: Recipe | null): RecipePatch {
  const patch = buildPatch(saved, current);
  return recipe?.servings ? patch : { ...patch, servings: current.servings };
}

// 表單的照片清單：上方照片依序，接著是各步驟的照片（依步驟順序）。ready 回傳這張照片的檔案傳完了沒；沒傳完的先不放
export function toPhotoInputs(form: EditorForm, ready: (id: string) => boolean): RecipePhotoInput[] {
  const input = (p: EditorPhoto, stepId?: string): RecipePhotoInput => ({
    id: p.id,
    owner_type: stepId ? 'recipe_step' : 'recipe',
    ...(stepId ? { owner_id: stepId } : {}),
    width: p.width,
    height: p.height,
    ...(p.takenAt ? { taken_at: p.takenAt } : {}),
  });
  return [
    ...form.photos.filter((p) => ready(p.id)).map((p) => input(p)),
    ...form.steps.flatMap((s) => (s.photo && ready(s.photo.id) ? [input(s.photo, s.id)] : [])),
  ];
}

// 照片有沒有改（順序、新增、移除都算）
export function photosChanged(saved: EditorForm, current: EditorForm, ready: (id: string) => boolean): boolean {
  const all = () => true;
  return JSON.stringify(toPhotoInputs(saved, all).map((p) => [p.id, p.owner_id])) !==
    JSON.stringify(toPhotoInputs(current, ready).map((p) => [p.id, p.owner_id]));
}

export function allPhotos(form: EditorForm): EditorPhoto[] {
  return [...form.photos, ...form.steps.flatMap((s) => (s.photo ? [s.photo] : []))];
}

// 發佈：要有菜名，也要至少一張照片
export function hasContent(form: EditorForm): boolean {
  return form.title.trim() !== '' && allPhotos(form).length > 0;
}

export function canAddPhoto(form: EditorForm): boolean {
  return form.photos.length < recipeLimits.photos;
}
export function canAddStep(form: EditorForm): boolean {
  return form.steps.length < recipeLimits.steps;
}

// 任何一個欄位超過長度上限
export function overLimit(form: EditorForm): { field: 'title' | 'story' | 'tips' | 'step'; over: number } | null {
  const checks: { field: 'title' | 'story' | 'tips' | 'step'; over: number }[] = [
    { field: 'title', over: overBy(form.title, textLimits.title) },
    { field: 'story', over: overBy(form.story, textLimits.story) },
    { field: 'tips', over: overBy(form.tips, textLimits.tips) },
    ...form.steps.map((s) => ({ field: 'step' as const, over: overBy(s.text, textLimits.step) })),
  ];
  return checks.find((c) => c.over > 0) ?? null;
}

// 草稿的空白判斷：整篇都沒有內容時不用存（開了編輯頁什麼都沒寫就離開，不留空草稿）
export function isBlank(form: EditorForm): boolean {
  return (
    form.title.trim() === '' &&
    form.story.trim() === '' &&
    form.photos.length === 0 &&
    form.ingredients.every((i) => i.text.trim() === '') &&
    form.steps.every((s) => s.text.trim() === '' && !s.photo) &&
    form.tips.trim() === '' &&
    form.highlights.length === 0 &&
    form.difficulty === null
  );
}

// 產品事件用：這篇做到哪（放棄時記 step）。只看有沒有內容，不記內容本身
export function recordProgress(form: EditorForm): 'blank' | 'photo' | 'text' | 'method' {
  if (form.ingredients.some((i) => i.text.trim() !== '') || form.steps.some((s) => s.text.trim() !== '') || form.tips.trim() !== '') return 'method';
  if (form.title.trim() !== '' || form.story.trim() !== '') return 'text';
  if (allPhotos(form).length > 0) return 'photo';
  return 'blank';
}

export { difficultyOverall };
