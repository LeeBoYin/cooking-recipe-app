// 料理反應（02 J 節）：代碼用英文，只加不刪。
// 順序就是「＋」面板的順序，同類排在一起：臉、手勢、符號、愛心、吃喝、食材。
// 資料庫 `reactions.kind` 的檢查要和這份的代碼一致（apps/web/src/data/reactionKinds.test.ts 會比對）。
export const REACTION_KINDS = [
  'yummy', 'drooling', 'want_to_learn', 'heart_eyes', 'warm', 'wow', 'lol', 'cool',
  'thumbs_up', 'amazing', 'chef_kiss', 'well_done', 'thanks', 'hug',
  'fire', 'perfect_score', 'pretty', 'celebrate',
  'love', 'heart_orange', 'heart_yellow', 'heart_green', 'heart_blue', 'heart_purple', 'heart_brown', 'heart_black',
  'goes_with_rice', 'spicy', 'want_to_eat', 'comfort_food', 'bento', 'cheers',
  'garlic', 'onion', 'egg', 'tomato', 'leafy_greens', 'mushroom', 'meat', 'shrimp',
  'fish', 'drumstick', 'potato', 'carrot', 'corn', 'broccoli', 'cheese', 'herb',
] as const;
export type ReactionKind = (typeof REACTION_KINDS)[number];

export const REACTION_EMOJI: Record<ReactionKind, string> = {
  yummy: '😋', drooling: '🤤', want_to_learn: '🤩', heart_eyes: '😍', warm: '🥰', wow: '😮', lol: '😂', cool: '😎',
  thumbs_up: '👍', amazing: '👏', chef_kiss: '👌', well_done: '💪', thanks: '🙏', hug: '🫂',
  goes_with_rice: '🍚', spicy: '🌶️', want_to_eat: '🍽️', comfort_food: '🍲', bento: '🍱', cheers: '🍻',
  garlic: '🧄', onion: '🧅', egg: '🥚', tomato: '🍅', leafy_greens: '🥬', mushroom: '🍄', meat: '🥩', shrimp: '🦐',
  fish: '🐟', drumstick: '🍗', potato: '🥔', carrot: '🥕', corn: '🌽', broccoli: '🥦', cheese: '🧀', herb: '🌿',
  love: '❤️', heart_orange: '🧡', heart_yellow: '💛', heart_green: '💚', heart_blue: '💙', heart_purple: '💜', heart_brown: '🤎', heart_black: '🖤',
  fire: '🔥', perfect_score: '💯', pretty: '✨', celebrate: '🎉',
};

// 「＋」面板不再列出的反應。代碼與圖案留著：按過的照樣顯示，舊版 App 也還送得進來
const RETIRED: ReadonlySet<ReactionKind> = new Set<ReactionKind>(['chef_kiss', 'hug', 'comfort_food', 'bento']);

// 「＋」面板可以挑的反應
export const REACTION_CHOICES: readonly ReactionKind[] = REACTION_KINDS.filter((k) => !RETIRED.has(k));

// 一直顯示在第一個的反應：紀錄是「好好吃」，分享出去的想做是「流口水」，歡迎卡片是「乾杯」
export function pinnedReaction(postKind: 'cook' | 'wish' | 'member_joined'): ReactionKind {
  if (postKind === 'wish') return 'drooling';
  return postKind === 'member_joined' ? 'cheers' : 'yummy';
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
