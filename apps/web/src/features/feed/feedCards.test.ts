import { describe, expect, it } from 'vitest';
import { decideCards, inviteCardShown, pickCard, recapCardShown, recapLate, shouldMarkRecapSeen, suggestionCardShown, type CardsInput } from './feedCards.ts';

const input = (over: Partial<CardsInput> = {}): CardsInput => ({
  feedReady: true,
  recapIn: true,
  recapAt: 100,
  peopleIn: true,
  inviteIn: true,
  promptIn: true,
  fromLast: false,
  recapCovered: false,
  ...over,
});

describe('decideCards', () => {
  it('動態還沒畫出來時不決定', () => {
    expect(decideCards(input({ feedReady: false }), null)).toBeNull();
  });

  it('畫出動態那一刻，已經回來的放、沒回來的不放', () => {
    expect(decideCards(input({ recapIn: false, inviteIn: true }), null)).toEqual({ recapIn: false, recapAt: 100, peopleIn: true, inviteIn: true, promptIn: true, fromLast: false, recapCovered: false });
    expect(decideCards(input({ recapIn: true, inviteIn: false }), null)).toEqual({ recapIn: true, recapAt: 100, peopleIn: true, inviteIn: false, promptIn: true, fromLast: false, recapCovered: false });
  });

  it('決定一次就沿用：之後才回來的不補放', () => {
    const first = decideCards(input({ recapIn: false, inviteIn: false }), null);
    const later = decideCards(input({ recapIn: true, recapAt: 200, inviteIn: true }), first);
    expect(later).toBe(first);
    expect(later).toEqual({ recapIn: false, recapAt: 100, peopleIn: true, inviteIn: false, promptIn: true, fromLast: false, recapCovered: false });
  });

  it('動態回到骨架就清掉，重新畫出來時重新決定', () => {
    const first = decideCards(input({ recapIn: false }), null);
    expect(decideCards(input({ feedReady: false }), first)).toBeNull();
    expect(decideCards(input({ recapIn: true, recapAt: 300 }), null)?.recapAt).toBe(300);
  });
});

describe('recapCardShown', () => {
  it('收合卡片已經全放了：不放近況', () => {
    const covered = decideCards(input({ recapCovered: true }), null);
    expect(recapCardShown(covered, { updatedAt: 100, expired: false })).toBe(false);
    // 一樣記下「看到這裡」
    expect(shouldMarkRecapSeen(covered, undefined)).toBe(true);
  });

  const decision = decideCards(input(), null);
  it('趕上了、還是同一份才畫', () => {
    expect(recapCardShown(decision, { updatedAt: 100, expired: false })).toBe(true);
  });
  it('沒趕上不畫，之後才回來的資料也不畫', () => {
    const late = decideCards(input({ recapIn: false, recapAt: 0 }), null);
    expect(recapCardShown(late, { updatedAt: 500, expired: false })).toBe(false);
  });
  it('重抓之後（更新時間變了、或放太久正在重抓）看過的就沒有了', () => {
    expect(recapCardShown(decision, { updatedAt: 200, expired: false })).toBe(false);
    expect(recapCardShown(decision, { updatedAt: 100, expired: true })).toBe(false);
  });
  it('還沒決定不畫', () => {
    expect(recapCardShown(null, { updatedAt: 100, expired: false })).toBe(false);
  });
});

describe('inviteCardShown', () => {
  it('趕上了而且要顯示才畫；按了收起之後不畫', () => {
    const decision = decideCards(input(), null);
    expect(inviteCardShown(decision, true)).toBe(true);
    expect(inviteCardShown(decision, false)).toBe(false);
    expect(inviteCardShown(decision, undefined)).toBe(false);
  });
  it('沒趕上就算之後回來說要顯示也不畫', () => {
    const decision = decideCards(input({ inviteIn: false }), null);
    expect(inviteCardShown(decision, true)).toBe(false);
  });
});

describe('shouldMarkRecapSeen', () => {
  it('趕上了就記，同一份只記一次', () => {
    const decision = decideCards(input(), null);
    expect(shouldMarkRecapSeen(decision, undefined)).toBe(true);
    expect(shouldMarkRecapSeen(decision, 100)).toBe(false);
    expect(shouldMarkRecapSeen(decision, 50)).toBe(true);
  });
  it('沒趕上不記：看到哪裡不動，下次打開還在', () => {
    expect(shouldMarkRecapSeen(decideCards(input({ recapIn: false }), null), undefined)).toBe(false);
  });
  it('動態還沒畫出來不記', () => {
    expect(shouldMarkRecapSeen(null, undefined)).toBe(false);
  });
});

describe('recapLate', () => {
  const last = decideCards(input({ recapIn: false, fromLast: true }), null);
  it('先畫了上次的動態，近況之後才回來：算晚到', () => {
    expect(recapLate(last, false)).toBe(false);
    expect(recapLate(last, true)).toBe(true);
  });
  it('趕上的、平常的動態沒趕上的都不算（照舊等下次打開）', () => {
    expect(recapLate(decideCards(input({ fromLast: true }), null), true)).toBe(false);
    expect(recapLate(decideCards(input({ recapIn: false }), null), true)).toBe(false);
    expect(recapLate(null, true)).toBe(false);
  });
});

describe('pickCard', () => {
  it('同一次只放一張：近況 > 可能認識的人 > 邀請朋友 > 提醒', () => {
    expect(pickCard({ recap: true, people: true, invite: true, prompt: true })).toBe('recap');
    expect(pickCard({ recap: false, people: true, invite: true, prompt: true })).toBe('people');
    expect(pickCard({ recap: false, people: false, invite: true, prompt: true })).toBe('invite');
    expect(pickCard({ recap: false, people: false, invite: false, prompt: true })).toBe('prompt');
    expect(pickCard({ recap: false, people: false, invite: false, prompt: false })).toBeNull();
  });
});

describe('suggestionCardShown', () => {
  it('趕上了而且有人可以列才畫', () => {
    const decision = decideCards(input(), null);
    expect(suggestionCardShown(decision, true)).toBe(true);
    expect(suggestionCardShown(decision, false)).toBe(false);
    expect(suggestionCardShown(decideCards(input({ peopleIn: false }), null), true)).toBe(false);
  });
});
