// 一份草稿可能同時開在兩台裝置上：別台發佈、改過或丟掉之後，這台不能刪掉或蓋掉它（02 A）。
import { parseEdit, sameEdit } from '../../photos/photoEdit.ts';
import type { Cook, CookPhoto, CookSourceWithAncestor, DraftPhotoInput, SourceInput, VersionChoice, CookFields } from '../../data/cooks.ts';

// 這台手上的草稿和伺服器比起來：published 已經發佈了、changed 別台改過、gone 別台丟掉了
export type DraftStale = 'published' | 'changed' | 'gone';

// knownUpdatedAt：這台最後讀到或存進去的 updated_at；null 是還沒存成功過
export function draftStale(
  server: Pick<Cook, 'status' | 'updated_at' | 'created_at'> | null,
  knownUpdatedAt: string | null,
): DraftStale | null {
  if (!server) return knownUpdatedAt === null ? null : 'gone';
  if (server.status !== 'draft') return 'published';
  // 沒存成功過卻已經有了：新增的回應沒收到，建立後沒動過就是自己那一次（和 save_cook 的規則相同）
  if (knownUpdatedAt === null) return server.updated_at === server.created_at ? null : 'changed';
  return server.updated_at === knownUpdatedAt ? null : 'changed';
}

// save_cook 送出去的一整份草稿
export interface DraftPayload {
  fields: CookFields;
  wishId: string | null;
  notSameKey: string | null;
  version: VersionChoice | null;
  photos: DraftPhotoInput[];
  sources: SourceInput[];
  // 請朋友來看勾了誰（只有自己看時是空的）
  lookInvites: string[];
}

export interface ServerDraft {
  cook: Cook;
  photos: CookPhoto[];
  sources: CookSourceWithAncestor[];
  lookInvites: string[];
}

// 清單的內容一樣（順序不算）
export const sameIds = (a: readonly string[], b: readonly string[]) => [...a].sort().join() === [...b].sort().join();

// 資料庫存之前會整理文字：菜名、副標題的換行變空格再去頭尾空格，做法只去頭尾空格
const oneLine = (s: string | null | undefined) => (s ?? '').replace(/\s*[\r\n]+\s*/g, ' ').replace(/^ +| +$/g, '');
const trimSpaces = (s: string | null | undefined) => (s ?? '').replace(/^ +| +$/g, '');

// 菜名、副標題超過上限幾個字（0 是沒超過）：整理文字與算字數的方法和資料庫相同（一個表情符號算一個字，不是兩個）
export const overLimit = (text: string, limit: number) => Math.max(0, Array.from(oneLine(text)).length - limit);

// 伺服器上的內容是不是和要送的一樣。用在兩個地方：剛讀回來、什麼都沒改的草稿不重存（不然另一台會以為被改過）；
// 存檔送到了但沒收到回應時，認得出那是自己存的，不是別台改的
export function sameDraft(server: ServerDraft, p: DraftPayload): boolean {
  const { cook } = server;
  const photos = [...server.photos].sort((a, b) => a.sort_order - b.sort_order);
  const sourceKeys = (list: { kind: string; id: string | null }[]) => list.map((s) => `${s.kind}:${s.id}`).sort().join();
  return (
    // 太長的菜名、副標題不會送出去（undefined），不拿來比
    (p.fields.title === undefined || oneLine(p.fields.title) === cook.title) &&
    (p.fields.subtitle === undefined || oneLine(p.fields.subtitle) === (cook.subtitle ?? '')) &&
    trimSpaces(p.fields.body) === (cook.body ?? '') &&
    p.fields.cooked_on === cook.cooked_on &&
    (p.fields.visibility === undefined || p.fields.visibility === cook.visibility) &&
    (p.fields.photo_ratio === undefined || p.fields.photo_ratio === cook.photo_ratio) &&
    p.wishId === cook.wish_id &&
    (oneLine(p.notSameKey) || null) === cook.not_same_dish_key &&
    (p.version === null || p.version.id === cook.version_id) &&
    sameIds(p.lookInvites, server.lookInvites) &&
    p.photos.length === photos.length &&
    p.photos.every(
      (x, i) =>
        x.id === photos[i]?.id &&
        (x.caption ?? null) === (photos[i]?.caption ?? null) &&
        // 沒帶 edit 的鍵是不動；帶了就要和雲端上的編輯一樣
        (x.edit === undefined || sameEdit(x.edit, parseEdit(photos[i]?.edit))),
    ) &&
    sourceKeys(p.sources.map((s) => ({ kind: s.kind, id: s.kind === 'ancestor' ? s.ancestor_id : s.source_cook_id }))) ===
      sourceKeys(server.sources.map((s) => ({ kind: s.kind, id: s.kind === 'ancestor' ? s.ancestor_id : s.source_cook_id })))
  );
}
