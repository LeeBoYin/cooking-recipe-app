import { describe, expect, it } from 'vitest';
import { draftStale, overLimit, sameDraft, type DraftPayload, type ServerDraft } from './draftSync.ts';

const at = '2026-12-13T10:00:00.000001+00:00';
const later = '2026-12-13T10:05:00.000001+00:00';
const draft = { status: 'draft', created_at: at, updated_at: later };

describe('draftStale', () => {
  it('和手上的一樣就沒事', () => expect(draftStale(draft, later)).toBeNull());
  it('別台發佈了', () => expect(draftStale({ ...draft, status: 'published' }, later)).toBe('published'));
  it('別台改過', () => expect(draftStale(draft, at)).toBe('changed'));
  it('別台丟掉了', () => expect(draftStale(null, at)).toBe('gone'));
  it('還沒存過的新草稿', () => expect(draftStale(null, null)).toBeNull());
  it('新增的回應沒收到：建立後沒動過就算自己的', () => {
    expect(draftStale({ ...draft, updated_at: at }, null)).toBeNull();
    expect(draftStale(draft, null)).toBe('changed');
  });
});

describe('overLimit', () => {
  it('剛好到上限不算超過', () => expect(overLimit('最近Threads有點流行的文學系季節菜', 20)).toBe(0));
  it('超過幾個字', () => expect(overLimit('最近Threads有點流行的文學系季節料理', 20)).toBe(1));
  it('頭尾空格不算、換行算一個空格', () => expect(overLimit('  紅燒\n\n肉 ', 4)).toBe(0));
  it('表情符號算一個字', () => expect(overLimit('🍲🍲', 2)).toBe(0));
});

describe('sameDraft', () => {
  const server = {
    cook: {
      title: '紅燒肉', subtitle: null, body: '先炒糖色\n再燉', cooked_on: '2026-12-13', visibility: 'friends',
      wish_id: null, not_same_dish_key: null, version_id: 'v1',
    },
    photos: [{ id: 'p2', sort_order: 1, caption: null }, { id: 'p1', sort_order: 0, caption: null }],
    sources: [{ kind: 'continue', source_cook_id: 'c9', ancestor_id: null }, { kind: 'ancestor', ancestor_id: 'a1', source_cook_id: null }],
    lookInvites: ['b', 'c'],
  } as unknown as ServerDraft;
  const payload: DraftPayload = {
    fields: { title: ' 紅燒肉 ', subtitle: '', body: '先炒糖色\n再燉', cooked_on: '2026-12-13' },
    wishId: null,
    notSameKey: null,
    version: { id: 'v1' },
    photos: [{ id: 'p1', width: 1, height: 1 }, { id: 'p2', width: 1, height: 1 }],
    sources: [{ kind: 'ancestor', ancestor_id: 'a1' }, { kind: 'continue', source_cook_id: 'c9' }],
    lookInvites: ['c', 'b'],
  };

  it('請朋友來看的清單不同就不一樣', () => {
    expect(sameDraft(server, { ...payload, lookInvites: ['b'] })).toBe(false);
    expect(sameDraft(server, { ...payload, lookInvites: [] })).toBe(false);
  });
  it('照片的編輯（裁切的位置）：和雲端上的一樣才算一樣；沒帶 edit 的鍵不比', () => {
    const crop = { cx: 0.3, cy: 0.5, zoom: 1.5 };
    const edited = { schemaVersion: 1, filter: 'original', strength: 50, crop };
    const withEdit = { ...server, photos: [{ id: 'p2', sort_order: 1, caption: null, edit: null }, { id: 'p1', sort_order: 0, caption: null, edit: edited }] } as unknown as ServerDraft;
    const sent = (p1: DraftPayload['photos'][number]['edit']): DraftPayload => ({
      ...payload,
      photos: [{ id: 'p1', width: 1, height: 1, edit: p1 }, { id: 'p2', width: 1, height: 1, edit: null }],
    });
    expect(sameDraft(withEdit, sent({ schemaVersion: 1, filter: 'original', strength: 50, crop }))).toBe(true);
    expect(sameDraft(withEdit, sent(null))).toBe(false);
    expect(sameDraft(withEdit, sent({ schemaVersion: 1, filter: 'original', strength: 50, crop: { ...crop, cx: 0.6 } }))).toBe(false);
    // 雲端沒有編輯、這裡也沒有（或置中、不放大的空編輯）：一樣
    expect(sameDraft(server, sent(null))).toBe(true);
    expect(sameDraft(server, sent({ schemaVersion: 1, filter: 'original', strength: 50 }))).toBe(true);
    expect(sameDraft(withEdit, payload)).toBe(true);
  });
  it('整理過的文字、來源順序不同都算一樣', () => expect(sameDraft(server, payload)).toBe(true));
  it('太長沒送出去的菜名、副標題不比', () => {
    const { title: _t, subtitle: _s, ...fields } = payload.fields;
    expect(sameDraft(server, { ...payload, fields })).toBe(true);
    expect(sameDraft(server, { ...payload, fields: { ...fields, body: '改過' } })).toBe(false);
  });
  it('菜名、做法、照片順序、來源、版本不同就不一樣', () => {
    expect(sameDraft(server, { ...payload, fields: { ...payload.fields, title: '東坡肉' } })).toBe(false);
    expect(sameDraft(server, { ...payload, fields: { ...payload.fields, body: '先炒糖色' } })).toBe(false);
    expect(sameDraft(server, { ...payload, photos: [...payload.photos].reverse() })).toBe(false);
    expect(sameDraft(server, { ...payload, sources: [] })).toBe(false);
    expect(sameDraft(server, { ...payload, version: { id: 'v2', new: true } })).toBe(false);
    expect(sameDraft(server, { ...payload, fields: { ...payload.fields, visibility: 'private' } })).toBe(false);
  });
});
