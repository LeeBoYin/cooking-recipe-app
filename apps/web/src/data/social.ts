// 留言與反應（02 J）。權限與封鎖都在資料庫；這裡只負責呼叫與轉換。
import { isReactionKind, type ReactionKind } from '@zhusha/core';
import { supabase } from './supabase.ts';

export interface ReactionSummary {
  kind: ReactionKind;
  // 只用來排序（多人按的在前），畫面不顯示次數
  count: number;
  mine: boolean;
}

// 卡片上的留言（02 G）：挑哪幾則、名字看不看得到都由資料庫判斷。
// level：self 自己、named 看得到名字、anonymous 看不到身分、gone 刪除帳號
export interface PreviewComment {
  id: string;
  text: string;
  createdAt: string;
  hearts: number;
  level: 'self' | 'named' | 'anonymous' | 'gone';
  name: string | null;
}

export interface PostSocial {
  reactions: ReactionSummary[];
  // 按了反應的人數（不是反應數：同一個人按兩種只算一人）
  reactorCount: number;
  commentCount: number;
  // 最多 2 則，舊的在前
  previewComments: PreviewComment[];
}

export interface CommentRow {
  id: string;
  userId: string | null;
  parentId: string | null;
  text: string;
  createdAt: string;
}

export class SocialError extends Error {
  constructor(
    public code: 'post_not_found' | 'comment_not_found' | 'comment_reply_invalid' | 'comment_forbidden' | 'text_too_long' | 'unknown',
  ) {
    super(code);
  }
}

function toError(e: { code?: string; message?: string }): SocialError {
  if (e.code === 'P0002') return new SocialError(e.message === 'comment_not_found' ? 'comment_not_found' : 'post_not_found');
  if (e.code === '23514' && e.message === 'comment_reply_invalid') return new SocialError('comment_reply_invalid');
  if (e.code === '42501' && e.message === 'comment_forbidden') return new SocialError('comment_forbidden');
  if (e.code === '22001') return new SocialError('text_too_long');
  return new SocialError('unknown');
}

interface SocialRow {
  post_id: string | null;
  reactions: unknown;
  comment_count: number | null;
  reactor_count: number | null;
  preview_comments: unknown;
}

interface PreviewRow {
  id: string;
  text: string;
  created_at: string;
  hearts: number;
  level: PreviewComment['level'];
  display_name: string | null;
}

export async function loadPostSocial(postIds: string[]): Promise<Record<string, PostSocial>> {
  if (postIds.length === 0) return {};
  const { data, error } = await supabase().rpc('post_social', { p_post_ids: postIds });
  if (error) throw error;
  const out: Record<string, PostSocial> = {};
  for (const r of data as SocialRow[]) {
    if (!r.post_id) continue;
    out[r.post_id] = {
      // 較新版本加的反應，這一版認不得，略過（沒有圖案與名稱可以畫）
      reactions: ((r.reactions as ReactionSummary[] | null) ?? []).filter((x) => isReactionKind(x.kind)),
      reactorCount: r.reactor_count ?? 0,
      commentCount: r.comment_count ?? 0,
      previewComments: ((r.preview_comments as PreviewRow[] | null) ?? []).map((c) => ({
        id: c.id,
        text: c.text,
        createdAt: c.created_at,
        hearts: c.hearts,
        level: c.level,
        name: c.display_name,
      })),
    };
  }
  return out;
}

// 沒有任何反應與留言（資料庫沒回這一則時也是這個）
export function emptySocial(): PostSocial {
  return { reactions: [], reactorCount: 0, commentCount: 0, previewComments: [] };
}

// 一批動態各自的反應與留言預覽：每一則都有值，資料庫沒回的當成沒有互動，格式和單張讀取（loadOnePostSocial）完全一樣
export function fillSocial(postIds: string[], loaded: Record<string, PostSocial>): Record<string, PostSocial> {
  const out: Record<string, PostSocial> = {};
  for (const id of postIds) out[id] = loaded[id] ?? emptySocial();
  return out;
}

export async function loadOnePostSocial(postId: string): Promise<PostSocial> {
  const all = await loadPostSocial([postId]);
  return all[postId] ?? emptySocial();
}

// 一則動態的留言，舊的在前。刪除的與互相封鎖的人的留言讀不到（資料庫的 RLS）
export async function listComments(postId: string): Promise<CommentRow[]> {
  const { data, error } = await supabase()
    .from('comments')
    .select('id, user_id, parent_comment_id, text, created_at')
    .eq('post_id', postId)
    .order('created_at', { ascending: true })
    .order('id', { ascending: true });
  if (error) throw error;
  return data.map((r) => ({ id: r.id, userId: r.user_id, parentId: r.parent_comment_id, text: r.text, createdAt: r.created_at }));
}

export async function addComment(input: { id: string; postId: string; text: string; parentId: string | null }): Promise<void> {
  const { error } = await supabase().rpc('add_comment', {
    p_id: input.id,
    p_post_id: input.postId,
    p_text: input.text,
    p_parent_id: input.parentId ?? undefined,
  });
  if (error) throw toError(error);
}

// 改自己的留言或回覆（不重發通知、不顯示已編輯）；回傳存好的內容
export async function updateComment(id: string, text: string): Promise<string> {
  const { data, error } = await supabase().rpc('update_comment', { p_id: id, p_text: text });
  if (error) throw toError(error);
  return data.text;
}

export async function deleteComment(id: string): Promise<void> {
  const { error } = await supabase().rpc('delete_comment', { p_id: id });
  if (error) throw toError(error);
}

// 回傳按完之後是不是按著
export async function toggleReaction(postId: string, kind: ReactionKind): Promise<boolean> {
  const { data, error } = await supabase().rpc('toggle_reaction', { p_post_id: postId, p_kind: kind });
  if (error) throw toError(error);
  return data;
}

// 留言的愛心（02 J）：一則動態底下每則留言的愛心數與自己有沒有按
export interface CommentHeart {
  count: number;
  mine: boolean;
  // 料理紀錄底下，這一則的主人按了（第一層是紀錄的作者，回覆是第一層留言的人）
  byHost: boolean;
}

export async function loadCommentHearts(postId: string): Promise<Record<string, CommentHeart>> {
  const { data, error } = await supabase().rpc('comment_hearts', { p_post_id: postId });
  if (error) throw error;
  const out: Record<string, CommentHeart> = {};
  for (const r of data) out[r.comment_id] = { count: r.count, mine: r.mine, byHost: r.by_host };
  return out;
}

// 回傳按完之後是不是按著
export async function toggleCommentHeart(commentId: string): Promise<boolean> {
  const { data, error } = await supabase().rpc('toggle_comment_reaction', { p_comment_id: commentId });
  if (error) throw toError(error);
  return data;
}

// 一則留言按愛心的人：和 loadReactors 同一套身分規則，一個人一列
export async function loadCommentReactors(commentId: string): Promise<Omit<ReactorPerson, 'kinds'>[]> {
  const { data, error } = await supabase().rpc('comment_reactors', { p_comment_id: commentId });
  if (error) throw toError(error);
  return data.map((r) => ({
    person: r.person,
    level: r.level as Reactor['level'],
    userId: r.user_id ?? null,
    name: r.display_name ?? null,
  }));
}

// 誰按了（02 J）：名單由資料庫照身分規則回傳。看不到身分的人 userId 與名字都是 null，只剩 person（同一份名單裡同一個人的編號）
export interface Reactor {
  kind: ReactionKind;
  person: number;
  level: 'self' | 'named' | 'anonymous';
  userId: string | null;
  name: string | null;
}

export async function loadReactors(postId: string): Promise<Reactor[]> {
  const { data, error } = await supabase().rpc('post_reactors', { p_post_id: postId });
  if (error) throw toError(error);
  return data.filter((r) => isReactionKind(r.kind)).map((r) => ({
    kind: r.kind as ReactionKind,
    person: r.person,
    level: r.level as Reactor['level'],
    userId: r.user_id ?? null,
    name: r.display_name ?? null,
  }));
}

// 一個人一列：按了哪幾種反應（依按的先後）
export interface ReactorPerson {
  person: number;
  level: Reactor['level'];
  userId: string | null;
  name: string | null;
  kinds: ReactionKind[];
}

export function groupReactors(rows: Reactor[], kind: ReactionKind | 'all'): ReactorPerson[] {
  const people = new Map<number, ReactorPerson>();
  for (const r of rows) {
    const p = people.get(r.person) ?? { person: r.person, level: r.level, userId: r.userId, name: r.name, kinds: [] };
    p.kinds.push(r.kind);
    people.set(r.person, p);
  }
  return [...people.values()]
    .filter((p) => kind === 'all' || p.kinds.includes(kind))
    .sort((a, b) => a.person - b.person);
}
