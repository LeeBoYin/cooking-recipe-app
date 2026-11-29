// 和大廚一起寫的面板（M1d-4，03〈和大廚一起寫〉）：這次打開面板的對話、問過的題目、上限與復原（純函式，方便測試）。
// 只活在面板裡：關掉面板就丟掉。表單的快照（給「復原」用）由編輯器的 hook 保管。
import {
  RECIPE_CHAT_MAX_ASKS,
  RECIPE_CHAT_MAX_TURNS,
  recipeGaps,
  type RecipeAsk,
  type RecipeAskRef,
  type RecipeAskTopic,
  type RecipeChatTurn,
  type RecipeGapTopic,
} from '@zhusha/core';
import { markChefChanges, NO_MARKS } from './marks.ts';
import type { EditorForm } from './model.ts';
import { refineCurrentOf } from './refine.ts';

const filled = (s: string) => s.trim() !== '';

// 下一句話走哪個任務：還沒有口述原文、食材和步驟也都是空的，才走口述整理；其他都走和大廚一起寫
export function chefRouteOf(form: EditorForm, dictation: string | null | undefined): 'dictate' | 'chat' {
  const hasMethod = form.ingredients.some((i) => filled(i.text)) || form.steps.some((s) => filled(s.text));
  return !dictation && !hasMethod ? 'dictate' : 'chat';
}

// ---- 問過的題目：用食材與步驟的 id 記，送出前才換成當下的編號 ----

export type AskedRef = { topic: RecipeAskTopic; id?: string };
export type PendingAsk = AskedRef & { question: string; options: string[] };

function listOf(topic: RecipeAskTopic): 'ingredients' | 'steps' | null {
  if (topic === 'amount') return 'ingredients';
  return topic === 'long_step' || topic === 'step_detail' ? 'steps' : null;
}

// 送給大廚的清單略過空白列，編號就是這份清單裡的位置（1 起算）
const sentIds = (form: EditorForm, list: 'ingredients' | 'steps'): string[] => form[list].filter((r) => filled(r.text)).map((r) => r.id);

// 大廚回的追問（編號是套用這一輪修改之後的）→ 用 id 記；對不到任何一項的丟掉
export function asksById(asks: readonly RecipeAsk[], form: EditorForm): PendingAsk[] {
  return asks.flatMap((a): PendingAsk[] => {
    const base = { topic: a.topic, question: a.question, options: a.options };
    const list = listOf(a.topic);
    if (!list) return [base];
    const id = typeof a.index === 'number' ? sentIds(form, list)[a.index - 1] : undefined;
    return id ? [{ ...base, id }] : [];
  });
}

const stillThere = (ref: AskedRef, form: EditorForm): boolean => {
  const list = listOf(ref.topic);
  return !list || (!!ref.id && sentIds(form, list).includes(ref.id));
};

// 換成當下的編號；被刪掉的那一項，它的題目一起拿掉
export function askedForSend(asked: readonly AskedRef[], form: EditorForm): RecipeAskRef[] {
  return asked.flatMap((a): RecipeAskRef[] => {
    const list = listOf(a.topic);
    if (!list) return [{ topic: a.topic }];
    const at = a.id ? sentIds(form, list).indexOf(a.id) : -1;
    return at < 0 ? [] : [{ topic: a.topic, index: at + 1 }];
  });
}

// ---- 對話 ----

// round 是第幾輪（1 起算）；null 是沒送成的話，不再送給大廚
export type ChatLine =
  | { kind: 'user'; text: string; round: number | null }
  | { kind: 'reply'; text: string; round: number; changeCount: number }
  | { kind: 'question'; text: string; round: number }
  | { kind: 'unavailable'; route: 'dictate' | 'chat'; gaps: RecipeGapTopic[] }
  | { kind: 'limit' };

export type ChatState = {
  lines: ChatLine[];
  rounds: number; // 成功的輪數
  reverted: number[]; // 復原過的輪
  undoable: number | null; // 可以復原的那一輪（只有最近一輪）
  asked: AskedRef[]; // 顯示過的題目（含略過的）
  current: PendingAsk | null; // 正在問的題目
  queue: PendingAsk[]; // 這一輪大廚回的下一題
};

export const EMPTY_CHAT: ChatState = { lines: [], rounds: 0, reverted: [], undoable: null, asked: [], current: null, queue: [] };

export const isFull = (s: ChatState): boolean => s.rounds >= RECIPE_CHAT_MAX_TURNS;
export const askRemaining = (s: ChatState): number => Math.max(0, RECIPE_CHAT_MAX_ASKS - s.asked.length);
// 問完（大廚回了話、沒有要問的）或到上限：「先這樣就好」換成「關閉」
export const isFinished = (s: ChatState): boolean => isFull(s) || (s.rounds > 0 && !s.current);

const sameRef = (a: AskedRef, b: AskedRef) => a.topic === b.topic && (listOf(a.topic) ? a.id === b.id : true);

// 從佇列拿下一題顯示：問過的、那一項已經不在的跳過；題數用完就不問
function askNext(s: ChatState, form: EditorForm): ChatState {
  const queue = [...s.queue];
  while (askRemaining(s) > 0 && queue.length > 0) {
    const next = queue.shift()!;
    if (!stillThere(next, form) || s.asked.some((a) => sameRef(a, next))) continue;
    return {
      ...s,
      current: next,
      queue,
      asked: [...s.asked, { topic: next.topic, ...(next.id ? { id: next.id } : {}) }],
      lines: [...s.lines, { kind: 'question', text: next.question, round: s.rounds }],
    };
  }
  return { ...s, current: null, queue: [] };
}

// 送給 recipe_chat 的對話：成功的往返，加上這一輪使用者的話；復原過的那一輪標 reverted
export function chatTurns(s: ChatState, text: string): RecipeChatTurn[] {
  const turns = s.lines.flatMap((l): RecipeChatTurn[] => {
    if (l.kind === 'unavailable' || l.kind === 'limit' || l.round === null) return [];
    return [{ role: l.kind === 'user' ? 'user' : 'chef', text: l.text, ...(s.reverted.includes(l.round) ? { reverted: true } : {}) }];
  });
  return [...turns, { role: 'user', text }];
}

// 一輪成功。form 是套用這一輪修改之後的表單
export function turnDone(s: ChatState, turn: { text: string; reply: string; changeCount: number; asks: PendingAsk[] }, form: EditorForm): ChatState {
  const round = s.rounds + 1;
  const next: ChatState = {
    ...s,
    rounds: round,
    undoable: turn.changeCount > 0 ? round : null,
    current: null,
    queue: turn.asks,
    lines: [...s.lines, { kind: 'user', text: turn.text, round }, { kind: 'reply', text: turn.reply, round, changeCount: turn.changeCount }],
  };
  // 到上限：不再問，大廚說一句，輸入列收起來
  return isFull(next) ? { ...next, queue: [], lines: [...next.lines, { kind: 'limit' }] } : askNext(next, form);
}

// 大廚現在不能用：不算一輪，正在問的題目留著可以再回答
export function turnFailed(s: ChatState, text: string, route: 'dictate' | 'chat', gaps: RecipeGapTopic[]): ChatState {
  return { ...s, lines: [...s.lines, { kind: 'user', text, round: null }, { kind: 'unavailable', route, gaps }] };
}

// 略過：不呼叫 AI（已經記成問過），顯示下一題；沒有下一題就什麼都不顯示
export function skipAsk(s: ChatState, form: EditorForm): ChatState {
  return askNext({ ...s, current: null }, form);
}

// 復原最近一輪。form 是復原後的表單：正在問的那一項如果跟著不見了，題目收起來
export function turnUndone(s: ChatState, form: EditorForm): ChatState {
  if (s.undoable === null) return s;
  const gone = !!s.current && !stillThere(s.current, form);
  return {
    ...s,
    reverted: [...s.reverted, s.undoable],
    undoable: null,
    current: gone ? null : s.current,
    queue: gone ? [] : s.queue,
  };
}

// ---- 這一輪改了哪裡 ----

// AI 不能用時列出還可以自己補的地方：只列主題
export function gapTopics(form: EditorForm): RecipeGapTopic[] {
  return [...new Set(recipeGaps(refineCurrentOf(form)).map((g) => g.topic))];
}

// 改了幾處（口述整理用；和大廚一起寫直接數大廚回的修改）：看得到小圓點的地方，加上整列拿掉的、第一次填進份量
export function countChanges(prev: EditorForm, next: EditorForm): number {
  const marks = markChefChanges(NO_MARKS, prev, next);
  const gone = (['ingredients', 'steps'] as const).reduce((n, list) => {
    const kept = new Set(next[list].map((r) => r.id));
    return n + prev[list].filter((r) => filled(r.text) && !kept.has(r.id)).length;
  }, 0);
  const servingsFilled = prev.servingsIsDefault && !next.servingsIsDefault && !marks.has('servings') ? 1 : 0;
  return marks.size + gone + servingsFilled;
}

// 編輯頁上第一個改到的地方（照畫面順序），給捲動與閃一下用。只拿掉東西時指向整份清單
export function firstChangedTarget(prev: EditorForm, next: EditorForm): string | null {
  const marks = markChefChanges(NO_MARKS, prev, next);
  if (marks.has('title')) return 'title';
  if (marks.has('story')) return 'story';
  if (marks.has('servings') || (prev.servingsIsDefault && !next.servingsIsDefault)) return 'servings';
  for (const [list, kind] of [['ingredients', 'ingredient'], ['steps', 'step']] as const) {
    const hit = next[list].find((r) => marks.has(`${kind}:${r.id}`));
    if (hit) return `${kind}:${hit.id}`;
    const kept = new Set(next[list].map((r) => r.id));
    if (prev[list].some((r) => filled(r.text) && !kept.has(r.id))) return list;
  }
  return marks.has('tips') ? 'tips' : null;
}
