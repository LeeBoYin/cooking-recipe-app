import { describe, expect, it } from 'vitest';
import { TRACK_MAX_BATCH, validateBatch, validateEvent, type TrackProps } from './events.ts';

const NOW = Date.parse('2026-11-22T02:00:00Z');
const S = '01234567-89ab-cdef-0123-456789abcdef';
const ev = (name: string, extra: Record<string, unknown> = {}) => ({ name, sessionId: S, at: '2026-11-22T01:59:00Z', ...extra });

describe('validateEvent', () => {
  it('白名單的事件與屬性通過', () => {
    expect(validateEvent(ev('app.open'), NOW)?.name).toBe('app.open');
    expect(validateEvent(ev('onboarding.step', { props: { step: 'vision', action: 'start' }, screen: 'onboarding' }), NOW)).toMatchObject({
      props: { step: 'vision', action: 'start' },
      screen: 'onboarding',
    });
    expect(validateEvent(ev('error', { props: { kind: 'network' } }), NOW)).not.toBeNull();
  });

  it('階段一的事件：發紀錄、想做、設定、參考連結', () => {
    const ok = (name: string, props?: Record<string, unknown>) => expect(validateEvent(ev(name, props ? { props } : {}), NOW)).not.toBeNull();
    const bad = (name: string, props?: Record<string, unknown>) => expect(validateEvent(ev(name, props ? { props } : {}), NOW)).toBeNull();
    ok('cook.start', { entry: 'plus' });
    bad('cook.start', { entry: '麻婆豆腐' });
    ok('cook.photos_picked', { picked: 11, cancelled: false });
    bad('cook.photos_picked', { picked: 12, cancelled: false });
    const publish = { entry: 'wish', photoCount: 3, hasBody: true, bodyLength: 'long', sourceContinue: false, sourceAdopt: false, sourceAncestor: true, visibility: 'friends', distanceSet: false, newVersion: true };
    ok('cook.publish', publish);
    bad('cook.publish', { ...publish, title: '麻婆豆腐' });
    bad('cook.publish', { ...publish, bodyLength: 120 });
    ok('cook.publish', { ...publish, moment: 'wish_done', lookInvites: 2 });
    bad('cook.publish', { ...publish, moment: 'third_time' });
    ok('cook.abandon', { step: 'write' });
    ok('cook.edited', { field: 'links' });
    ok('link.pasted', { kind: 'video', result: 'partial', where: 'wish' });
    bad('link.pasted', { kind: 'video', result: 'partial', where: 'wish', url: 'https://example.com' });
    ok('wish.add', { entry: 'manual', shared: true });
    bad('wish.add', { entry: 'manual' });
    ok('settings.changed', { key: 'theme' });
    ok('settings.changed', { key: 'feed_order' });
    ok('settings.changed', { key: 'suggest_me' });
    ok('settings.changed', { key: 'show_suggestions' });
    ok('social.reactors_opened', { target: 'wish', of: 'post' });
    ok('social.reactors_opened', { target: 'cook', of: 'comment' });
    bad('social.reactors_opened', { target: 'comment', of: 'post' });
    bad('social.reactors_opened', { target: 'wish', of: 'reply' });
    ok('social.comment_reaction', { target: 'cook', added: true, reply: false });
    bad('social.comment_reaction', { target: 'cook', added: true, reply: false, text: '內容' });
    bad('settings.changed', { key: 'theme', value: 'dark' });
    ok('onboarding.step', { step: 'inviter_cooks', action: 'skip' });
    ok('error', { kind: 'link_fetch' });
    bad('error', { kind: 'ai_blocked' });
  });

  it('不在白名單的名稱、已拿掉的事件被擋', () => {
    expect(validateEvent(ev('app.hack'), NOW)).toBeNull();
    expect(validateEvent(ev('chat.start'), NOW)).toBeNull();
    expect(validateEvent(ev('constructor'), NOW)).toBeNull();
    expect(validateEvent(ev('__proto__'), NOW)).toBeNull();
  });

  it('屬性：列舉值要在清單內、不能多給也不能少給、不能是自由文字', () => {
    const step = (props: Record<string, unknown>) => validateEvent(ev('onboarding.step', { props }), NOW);
    expect(step({ step: '我的食譜很好吃', action: 'start' })).toBeNull();
    expect(step({ step: 'vision' })).toBeNull();
    expect(step({ step: 'vision', action: 'start', title: '麻婆豆腐' })).toBeNull();
    expect(validateEvent(ev('onboarding.step'), NOW)).toBeNull();
    expect(validateEvent(ev('app.open', { props: { title: '麻婆豆腐' } }), NOW)).toBeNull();
  });

  it('screen 只能是固定清單；sessionId 要是 UUID；時間要合理', () => {
    expect(validateEvent(ev('app.open', { screen: '/cooks/123' }), NOW)).toBeNull();
    expect(validateEvent({ ...ev('app.open'), sessionId: 'abc' }, NOW)).toBeNull();
    expect(validateEvent(ev('app.open', { at: '2026-11-22T03:00:00Z' }), NOW)).toBeNull();
    expect(validateEvent(ev('app.open', { at: '2026-11-20T01:00:00Z' }), NOW)).toBeNull();
    expect(validateEvent(ev('app.open', { at: 'yesterday' }), NOW)).toBeNull();
    expect(validateEvent('app.open', NOW)).toBeNull();
    expect(validateEvent(null, NOW)).toBeNull();
  });

  it('整理後只留白名單的欄位', () => {
    const out = validateEvent({ ...ev('app.open'), userId: 'x', extra: 1 }, NOW);
    expect(Object.keys(out ?? {}).sort()).toEqual(['at', 'name', 'sessionId']);
  });
});

describe('validateBatch', () => {
  const base = { appVersion: '0.1.0', platform: 'ios', installed: false };
  it('丟掉不合格的、其他照收', () => {
    const r = validateBatch({ ...base, events: [ev('app.open'), ev('nope'), 5] }, NOW);
    expect(r?.batch.events).toHaveLength(1);
    expect(r?.dropped).toBe(2);
  });
  it('超過一批上限的算丟掉', () => {
    const r = validateBatch({ ...base, events: Array.from({ length: TRACK_MAX_BATCH + 4 }, () => ev('app.open')) }, NOW);
    expect(r?.batch.events).toHaveLength(TRACK_MAX_BATCH);
    expect(r?.dropped).toBe(4);
  });
  it('整批欄位不合格回 null', () => {
    expect(validateBatch({ ...base, platform: 'x', events: [] }, NOW)).toBeNull();
    expect(validateBatch({ ...base, appVersion: '', events: [] }, NOW)).toBeNull();
    expect(validateBatch({ ...base, installed: 'yes', events: [] }, NOW)).toBeNull();
    expect(validateBatch({ ...base, events: 'x' }, NOW)).toBeNull();
    expect(validateBatch(null, NOW)).toBeNull();
  });
});

describe('型別', () => {
  it('屬性型別由白名單推導（送錯會在型別檢查被擋）', () => {
    const ok: TrackProps<'error'> = { kind: 'network' };
    // @ts-expect-error 列舉以外的值
    const bad: TrackProps<'error'> = { kind: 'free text' };
    expect([ok, bad]).toHaveLength(2);
  });
});
