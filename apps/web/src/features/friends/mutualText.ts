import { t } from '../../i18n/index.ts';

// 「阿美、阿華的朋友」「阿美、阿華等人的朋友」：好友邀請、可能認識的人、個人小卡共用。不寫人數
export const mutualText = (names: string[], more: boolean) =>
  t(more ? 'friends.suggestions.mutualMore' : 'friends.suggestions.mutual', { names: names.join('、') });
