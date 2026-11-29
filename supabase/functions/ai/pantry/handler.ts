// pantry_by_voice（M1c-P4）：用說的管理食材。
// 流程：驗證輸入 → 帳號與開關 → 組提示詞、呼叫 Claude → 驗證格式 → 程式把整理卡驗證成可以套用的內容（編號、日期、長度、名稱對字典）→ 回傳。
// 什麼都不存：使用者在面板確認後，由手機呼叫 apply_pantry_changes。紀錄只有數量與原因代號，不含使用者說的話與食材名稱。
import {
  isDate,
  PANTRY_GROUP_MAX,
  PANTRY_NAME_MAX,
  PANTRY_NOTE_MAX,
  PANTRY_VOICE_MAX_CHARS,
  PANTRY_VOICE_MAX_ITEMS,
  PANTRY_VOICE_MAX_TURNS,
  PANTRY_ZONES,
  pantryAsk,
  pantryChanges,
  PANTRY_REPLY_MAX,
  type PantryCurrentItem,
  type PantryProposal,
  type PantryTurn,
  type PantryVoiceInput,
  type PantryVoiceResponse,
  type RawPantry,
} from '../../../../packages/core/src/index.ts';
import { matchIngredientName, sameItem } from '../../../../packages/ingredients/src/index.ts';
import { type AiErrorCode, type Deps, runAi, type TaskDefinition } from '../pipeline.ts';
import { recordOutcome, type Rpc } from '../usage.ts';
import { buildPantryPrompt, PANTRY_SCHEMA } from './prompt.ts';

export type PantryRunResult = { ok: true; data: PantryVoiceResponse } | { ok: false; error: AiErrorCode };

export interface PantryDeps {
  ai: Deps;
  rpc: Rpc;
}

export const MAX_ATTEMPTS = 2; // 格式不對、被截斷：重試一次

const len = (s: string) => [...s].length;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Obj = Record<string, unknown>;
// 是物件，而且沒有清單以外的鍵
function only(v: unknown, keys: string[]): Obj | null {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return null;
  return Object.keys(v).every((k) => keys.includes(k)) ? (v as Obj) : null;
}

const isName = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '' && len(v) <= PANTRY_NAME_MAX;
const isId = (v: unknown): v is string => typeof v === 'string' && UUID.test(v);
const isDictId = (v: unknown) => v === null || (typeof v === 'string' && v.length > 0 && v.length <= 80);
const isZone = (v: unknown) => (PANTRY_ZONES as readonly unknown[]).includes(v);
const isBool = (v: unknown): v is boolean => typeof v === 'boolean';
const isDateOrNull = (v: unknown) => v === null || isDate(v);

function list<T>(v: unknown, max: number, item: (x: unknown) => boolean): T[] | null {
  return Array.isArray(v) && v.length <= max && v.every(item) ? (v as T[]) : null;
}

function isCurrentItem(v: unknown): boolean {
  const o = only(v, ['id', 'name', 'ingredient_id', 'zone', 'want_to_use_soon', 'running_low', 'expires_at', 'added_on']);
  return !!o && isId(o.id) && isName(o.name) && isDictId(o.ingredient_id) && isZone(o.zone) && isBool(o.want_to_use_soon) &&
    isBool(o.running_low) && isDateOrNull(o.expires_at) && isDate(o.added_on);
}

function parseProposal(v: unknown): PantryProposal | null {
  const o = only(v, ['add', 'update', 'remove', 'shopping']);
  if (!o) return null;
  const add = list<PantryProposal['add'][number]>(o.add, PANTRY_GROUP_MAX, (x) => {
    const a = only(x, ['name', 'ingredient_id', 'zone', 'want_to_use_soon', 'running_low', 'expires_at']);
    return !!a && isName(a.name) && isDictId(a.ingredient_id) && (a.zone === null || isZone(a.zone)) && isBool(a.want_to_use_soon) &&
      isBool(a.running_low) && isDateOrNull(a.expires_at);
  });
  const update = list<PantryProposal['update'][number]>(o.update, PANTRY_GROUP_MAX, (x) => {
    const u = only(x, ['id', 'restock', 'zone', 'want_to_use_soon', 'running_low', 'expires_at']);
    return !!u && isId(u.id) && (!('restock' in u) || (u.restock === true && isBool(u.running_low))) && (!('zone' in u) || isZone(u.zone)) && (!('want_to_use_soon' in u) || isBool(u.want_to_use_soon)) &&
      (!('running_low' in u) || isBool(u.running_low)) && (!('expires_at' in u) || isDateOrNull(u.expires_at));
  });
  const remove = list<PantryProposal['remove'][number]>(o.remove, PANTRY_GROUP_MAX, (x) => {
    const r = only(x, ['id']);
    return !!r && isId(r.id);
  });
  const shopping = list<PantryProposal['shopping'][number]>(o.shopping, PANTRY_GROUP_MAX, (x) => {
    const s = only(x, ['name', 'ingredient_id', 'note']);
    return !!s && isName(s.name) && isDictId(s.ingredient_id) && (s.note === null || (typeof s.note === 'string' && len(s.note) <= PANTRY_NOTE_MAX));
  });
  return add && update && remove && shopping ? { add, update, remove, shopping } : null;
}

// turns：使用者與大廚各最多 5 則，最後一則是使用者的話
function parseTurns(v: unknown): PantryTurn[] | null {
  if (!Array.isArray(v) || v.length === 0 || v.length > PANTRY_VOICE_MAX_TURNS * 2) return null;
  const turns: PantryTurn[] = [];
  for (const t of v) {
    const o = only(t, ['role', 'text']);
    if (!o || (o.role !== 'user' && o.role !== 'chef') || typeof o.text !== 'string') return null;
    const text = o.text.trim();
    if (text === '' || len(text) > PANTRY_VOICE_MAX_CHARS) return null;
    turns.push({ role: o.role, text });
  }
  if (turns.at(-1)?.role !== 'user') return null;
  if (['user', 'chef'].some((r) => turns.filter((t) => t.role === r).length > PANTRY_VOICE_MAX_TURNS)) return null;
  return turns;
}

export function parsePantryInput(raw: unknown): { ok: true; value: PantryVoiceInput } | { ok: false } {
  const o = only(raw, ['turns', 'lang', 'current', 'proposal', 'today']);
  if (!o) return { ok: false };
  const turns = parseTurns(o.turns);
  const current = list<PantryCurrentItem>(o.current, PANTRY_VOICE_MAX_ITEMS, isCurrentItem);
  const proposal = o.proposal === null ? null : parseProposal(o.proposal);
  if (!turns || !current || (o.proposal !== null && !proposal)) return { ok: false };
  if (typeof o.lang !== 'string' || o.lang.length === 0 || o.lang.length > 20) return { ok: false };
  if (!isDate(o.today)) return { ok: false };
  return { ok: true, value: { turns, lang: o.lang, current, proposal, today: o.today } };
}

export async function runPantryVoice(deps: PantryDeps, userId: string, rawInput: unknown): Promise<PantryRunResult> {
  const parsed = parsePantryInput(rawInput);
  if (!parsed.ok) return { ok: false, error: 'invalid_input' };
  const input = parsed.value;

  const account = await deps.ai.getContext(userId);
  if (!account || account.status !== 'active') return { ok: false, error: 'account_inactive' };
  if (account.ai_paused) return { ok: false, error: 'ai_paused' };
  if (!account.ai_enabled) return { ok: false, error: 'ai_disabled' };

  const said = len(input.turns.at(-1)!.text);
  const def: TaskDefinition<Record<string, never>> = {
    parseInput: () => ({ ok: true, value: {} }),
    buildPrompt: () => buildPantryPrompt(input),
    outputSchema: PANTRY_SCHEMA,
    inputSize: () => ({ length: said, limit: PANTRY_VOICE_MAX_CHARS }),
  };
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    // 第三個參數只用來算「是不是同樣的輸入」的雜湊，不存內容
    const result = await runAi({ ...deps.ai, tasks: { pantry_by_voice: def as never } }, userId, 'pantry_by_voice', { attempt, turns: input.turns });
    const raw = result.ok ? (result.output as RawPantry) : null;
    const reply = [...(raw?.reply.trim() ?? '')].slice(0, PANTRY_REPLY_MAX).join('');
    if (!raw || reply === '') {
      const error = result.ok ? 'invalid_output' : result.error;
      if ((error === 'invalid_output' || error === 'truncated') && attempt < MAX_ATTEMPTS) continue;
      if (error === 'invalid_output' || error === 'truncated') await recordOutcome(deps.rpc, userId, 'pantry_by_voice', 'blocked');
      return { ok: false, error };
    }
    const { proposal, missing } = pantryChanges(input.current, input.today, raw, { match: matchIngredientName, same: sameItem });
    const ask = pantryAsk(raw.ask);
    console.log('ai: pantry_by_voice checked', JSON.stringify({
      attempt, turns: input.turns.length, items: input.current.length,
      add: proposal.add.length, update: proposal.update.length, remove: proposal.remove.length, shopping: proposal.shopping.length,
      missing: missing.length, ask: !!ask,
    }));
    await recordOutcome(deps.rpc, userId, 'pantry_by_voice', attempt === 1 ? 'passed' : 'rewritten');
    return { ok: true, data: { status: 'ok', reply, proposal, missing, ...(ask ? { ask } : {}) } };
  }
  return { ok: false, error: 'invalid_output' };
}
