// 精選的料理反應（02 J 節）：24 個，代碼用英文，之後只加不刪。
// 順序就是「＋」面板的順序；資料庫 `reactions.kind` 的檢查要和這份一致（有測試比對）。
export const REACTION_KINDS = [
  'yummy', 'want_to_learn', 'amazing', 'fire', 'drooling', 'heart_eyes', 'love', 'warm',
  'chef_kiss', 'perfect_score', 'thumbs_up', 'wow', 'lol', 'pretty', 'cheers', 'goes_with_rice',
  'spicy', 'want_to_eat', 'comfort_food', 'bento', 'hug', 'well_done', 'thanks', 'cool',
] as const;
export type ReactionKind = (typeof REACTION_KINDS)[number];

export const REACTION_EMOJI: Record<ReactionKind, string> = {
  yummy: '😋', want_to_learn: '🤩', amazing: '👏', fire: '🔥', drooling: '🤤', heart_eyes: '😍',
  love: '❤️', warm: '🥰', chef_kiss: '🤌', perfect_score: '💯', thumbs_up: '👍', wow: '😮',
  lol: '😂', pretty: '✨', cheers: '🥂', goes_with_rice: '🍚', spicy: '🌶️', want_to_eat: '🍽️',
  comfort_food: '🍲', bento: '🍱', hug: '🫂', well_done: '💪', thanks: '🙏', cool: '😎',
};

// 一直顯示在第一個的反應：紀錄（與歡迎卡片）是「好好吃」，分享出去的想做是「流口水」
export function pinnedReaction(postKind: 'cook' | 'wish' | 'member_joined'): ReactionKind {
  return postKind === 'wish' ? 'drooling' : 'yummy';
}

export function isReactionKind(v: string): v is ReactionKind {
  return (REACTION_KINDS as readonly string[]).includes(v);
}

// 通知與推播最多列出幾個 emoji，超過的用「…」收尾
export const REACTION_EMOJI_MAX = 5;

// 通知裡的反應 emoji（通知中心與推播共用）：照反應列的順序排，不認得的種類略過；沒有就回空字串
export function reactionEmojis(kinds: readonly string[]): string {
  const emojis = REACTION_KINDS.filter((k) => kinds.includes(k)).map((k) => REACTION_EMOJI[k]);
  return emojis.length > REACTION_EMOJI_MAX ? `${emojis.slice(0, REACTION_EMOJI_MAX).join(' ')} …` : emojis.join(' ');
}
