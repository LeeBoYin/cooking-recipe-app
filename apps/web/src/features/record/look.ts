import type { LookSuggestion } from '../../data/cooks.ts';
import type { Friend } from '../../data/friends.ts';
import { t } from '../../i18n/index.ts';

// 跟這道菜有關的朋友先列（推薦你這道的在也想做前面），其他照好友清單的順序
export function lookFriendOrder(friends: readonly Friend[], suggestions: readonly LookSuggestion[]) {
  const reasons = new Map(suggestions.map((s) => [s.friendId, s.reason]));
  const rank = { source: 0, also: 1 };
  return friends
    .map((friend) => ({ friend, reason: reasons.get(friend.friendId) ?? null }))
    .sort((a, b) => (a.reason ? rank[a.reason] : 2) - (b.reason ? rank[b.reason] : 2));
}

// 列表右邊寫勾了誰：「阿美、阿傑」、超過兩位「阿美和其他 2 位」、沒勾「選朋友」。只算現在還是好友的人
export function lookSummary(friends: readonly Friend[] | undefined, selected: readonly string[]): string {
  if (!friends) return '';
  const names = friends.filter((f) => selected.includes(f.friendId)).map((f) => f.displayName);
  const [first, second] = names;
  if (first === undefined) return t('record.look.pick');
  if (second === undefined) return first;
  if (names.length === 2) return t('record.look.two', { a: first, b: second });
  return t('record.look.more', { name: first, count: names.length - 1 });
}
