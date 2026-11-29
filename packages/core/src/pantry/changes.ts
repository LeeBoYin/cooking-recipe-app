// 用說的管理食材（M1c-P4，03〈用說的管理食材〉）：`ai` 函式 pantry_by_voice 任務的輸入、回傳，
// 以及「模型回的整理卡 → 程式驗證成可以套用的整理卡」的規則。前端（整理卡、套用）與 Edge Functions 共用。
// core 不依賴食材字典：名稱對字典、是不是同一樣由呼叫端傳進來（@zhusha/ingredients 的 matchIngredientName、sameItem）。

export const PANTRY_VOICE_MAX_CHARS = 500; // 每一則話的字數上限
export const PANTRY_VOICE_MAX_TURNS = 5; // 一次最多說幾輪
export const PANTRY_VOICE_MAX_ITEMS = 300; // 送出去的食材上限
export const PANTRY_GROUP_MAX = 100; // 整理卡每組上限（apply_pantry_changes 的上限）
export const PANTRY_NAME_MAX = 60; // raw_name
export const PANTRY_NOTE_MAX = 100; // 購物清單備註
export const PANTRY_REPLY_MAX = 200;
export const PANTRY_QUESTION_MAX = 120;
export const PANTRY_OPTION_MAX = 30;
export const PANTRY_MISSING_MAX = 20;
export const PANTRY_EXPIRY_MAX_YEARS = 3;

export const PANTRY_ZONES = ['seasoning', 'fridge', 'freezer', 'pantry'] as const;
export type PantryZone = (typeof PANTRY_ZONES)[number];

// 廚房現在「有」的一樣食材。日期是 YYYY-MM-DD
export interface PantryCurrentItem {
  id: string;
  name: string;
  ingredient_id: string | null;
  zone: PantryZone;
  want_to_use_soon: boolean;
  running_low: boolean;
  expires_at: string | null;
  added_on: string;
}

export interface PantryAdd {
  name: string;
  ingredient_id: string | null;
  zone: PantryZone | null; // null：沒說，手機用預設
  want_to_use_soon: boolean;
  running_low: boolean;
  expires_at: string | null;
}

// 只帶要改的欄位；expires_at 是 null 表示清掉期限
export interface PantryUpdate {
  id: string;
  // 又買回來了：套用時和再加入一次一樣（加入日期更新）。這種列一定帶 running_low
  restock?: true;
  zone?: PantryZone;
  want_to_use_soon?: boolean;
  running_low?: boolean;
  expires_at?: string | null;
}

export interface PantryRemove {
  id: string;
}

export interface PantryShopping {
  name: string;
  ingredient_id: string | null;
  note: string | null;
}

// 完整的整理卡（不是差異）
export interface PantryProposal {
  add: PantryAdd[];
  update: PantryUpdate[];
  remove: PantryRemove[];
  shopping: PantryShopping[];
}

export interface PantryTurn {
  role: 'user' | 'chef';
  text: string;
}

export interface PantryVoiceInput {
  turns: PantryTurn[];
  lang: string;
  current: PantryCurrentItem[];
  proposal: PantryProposal | null;
  today: string; // 廚房時區的今天
}

export interface PantryAsk {
  question: string;
  options: string[];
}

export type PantryVoiceResponse = {
  status: 'ok';
  reply: string;
  proposal: PantryProposal;
  ask?: PantryAsk;
  missing: string[]; // 使用者提到、但廚房裡沒有的東西
};

// 模型回傳的原始整理卡（還沒驗證）。item 是 1 起算、對應送出去的食材清單
export interface RawPantryFields {
  zone?: string;
  soon?: boolean;
  low?: boolean;
  expires?: string; // YYYY-MM-DD；update 可以是 'clear'
}

export interface RawPantry {
  reply: string;
  add: ({ name: string } & RawPantryFields)[];
  update: ({ item: number } & RawPantryFields)[];
  remove: number[];
  shopping: { name: string; note?: string }[];
  missing: string[];
  ask?: { question: string; options: string[] };
}

export interface PantryNames {
  match(name: string): string | null; // 名稱對字典
  same(a: { ingredient_id: string | null; raw_name: string }, b: { ingredient_id: string | null; raw_name: string }): boolean;
}

const len = (s: string): number => [...s].length;
const clip = (s: string, max: number): string => [...s].slice(0, max).join('');

export function isDate(s: unknown): s is string {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const t = Date.parse(`${s}T00:00:00Z`);
  return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === s;
}

// 期限最晚能到哪一天：3 年後的同一天
export function maxExpiry(today: string): string {
  const [y, m, d] = today.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y + PANTRY_EXPIRY_MAX_YEARS, m - 1, d)).toISOString().slice(0, 10);
}

export function isExpiryInRange(date: unknown, today: string): date is string {
  return isDate(date) && date >= today && date <= maxExpiry(today);
}

const isZone = (z: unknown): z is PantryZone => (PANTRY_ZONES as readonly unknown[]).includes(z);

// 和目前一樣的欄位拿掉
function diffFields(item: PantryCurrentItem, raw: RawPantryFields, today: string): Omit<PantryUpdate, 'id'> {
  const out: Omit<PantryUpdate, 'id'> = {};
  if (isZone(raw.zone) && raw.zone !== item.zone) out.zone = raw.zone;
  if (typeof raw.soon === 'boolean' && raw.soon !== item.want_to_use_soon) out.want_to_use_soon = raw.soon;
  if (typeof raw.low === 'boolean' && raw.low !== item.running_low) out.running_low = raw.low;
  if (raw.expires === 'clear') {
    if (item.expires_at !== null) out.expires_at = null;
  } else if (isExpiryInRange(raw.expires, today) && raw.expires !== item.expires_at) {
    out.expires_at = raw.expires;
  }
  return out;
}

function cleanName(raw: string): string | null {
  const name = raw.trim().replace(/\s+/g, ' ');
  return name === '' || len(name) > PANTRY_NAME_MAX ? null : name;
}

// 對不上的動作丟掉；同一樣食材只採用第一個動作（順序：修改 → 移除 → 新增）。購物清單另外算
export function pantryChanges(
  current: readonly PantryCurrentItem[],
  today: string,
  raw: RawPantry,
  names: PantryNames,
): { proposal: PantryProposal; missing: string[] } {
  const proposal: PantryProposal = { add: [], update: [], remove: [], shopping: [] };
  const touched = new Set<string>();
  const itemAt = (n: number): PantryCurrentItem | undefined => (Number.isInteger(n) ? current[n - 1] : undefined);
  const asItem = (name: string) => ({ ingredient_id: names.match(name), raw_name: name });
  const existing = (x: { ingredient_id: string | null; raw_name: string }) =>
    current.find((c) => names.same({ ingredient_id: c.ingredient_id, raw_name: c.name }, x));

  for (const u of raw.update) {
    const item = itemAt(u.item);
    if (!item || touched.has(item.id) || proposal.update.length >= PANTRY_GROUP_MAX) continue;
    const fields = diffFields(item, u, today);
    if (Object.keys(fields).length === 0) continue;
    touched.add(item.id);
    proposal.update.push({ id: item.id, ...fields });
  }

  for (const n of raw.remove) {
    const item = itemAt(n);
    if (!item || touched.has(item.id) || proposal.remove.length >= PANTRY_GROUP_MAX) continue;
    touched.add(item.id);
    proposal.remove.push({ id: item.id });
  }

  const added: { ingredient_id: string | null; raw_name: string }[] = [];
  for (const a of raw.add) {
    const name = cleanName(a.name);
    if (!name) continue;
    const x = asItem(name);
    const have = existing(x);
    if (have) {
      // 廚房已經有的再說「買了」→ 列在修改，標成又買回來。套用時走新增，所以和新增合計上限
      if (proposal.add.length + proposal.update.filter((u) => u.restock).length >= PANTRY_GROUP_MAX) continue;
      const same = proposal.update.find((u) => u.id === have.id);
      if (same) {
        same.restock = true;
        same.running_low ??= false;
        continue;
      }
      if (touched.has(have.id) || proposal.update.length >= PANTRY_GROUP_MAX) continue;
      touched.add(have.id);
      proposal.update.push({ id: have.id, ...diffFields(have, a, today), restock: true, running_low: a.low === true });
      continue;
    }
    if (added.some((o) => names.same(o, x)) || proposal.add.length + proposal.update.filter((u) => u.restock).length >= PANTRY_GROUP_MAX) continue;
    added.push(x);
    proposal.add.push({
      name,
      ingredient_id: x.ingredient_id,
      zone: isZone(a.zone) ? a.zone : null,
      want_to_use_soon: a.soon === true,
      running_low: a.low === true,
      expires_at: isExpiryInRange(a.expires, today) ? a.expires : null,
    });
  }

  const wanted: { ingredient_id: string | null; raw_name: string }[] = [];
  for (const s of raw.shopping) {
    const name = cleanName(s.name);
    if (!name) continue;
    const x = asItem(name);
    if (wanted.some((o) => names.same(o, x)) || proposal.shopping.length >= PANTRY_GROUP_MAX) continue;
    wanted.push(x);
    const note = clip((s.note ?? '').trim(), PANTRY_NOTE_MAX);
    proposal.shopping.push({ name, ingredient_id: x.ingredient_id, note: note === '' ? null : note });
  }

  const missing: string[] = [];
  for (const m of raw.missing) {
    const name = cleanName(m);
    if (!name || existing(asItem(name)) || missing.includes(name) || missing.length >= PANTRY_MISSING_MAX) continue;
    missing.push(name);
  }

  return { proposal, missing };
}

// 大廚的問題：問題加 2–4 個選項，不合的整個不要
export function pantryAsk(raw: RawPantry['ask']): PantryAsk | undefined {
  if (!raw) return undefined;
  const question = clip(raw.question.trim(), PANTRY_QUESTION_MAX);
  const options = [...new Set(raw.options.map((o) => o.trim()).filter((o) => o !== '' && len(o) <= PANTRY_OPTION_MAX))].slice(0, 4);
  return question !== '' && options.length >= 2 ? { question, options } : undefined;
}
