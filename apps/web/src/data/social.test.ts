import { describe, expect, it, vi } from 'vitest';

const rpc = vi.fn();
vi.mock('./supabase.ts', () => ({ supabase: () => ({ rpc }) }));

import { loadPostSocial, loadReactors } from './social.ts';

// 較新版本加的反應，這一版沒有圖案與名稱可以畫：讀的時候要略過，不然畫反應列會出錯
describe('認不得的反應', () => {
  it('反應列只留認得的', async () => {
    rpc.mockResolvedValueOnce({
      data: [{
        post_id: 'p1',
        reactions: [{ kind: 'yummy', count: 1, mine: false }, { kind: 'from_the_future', count: 2, mine: true }],
        comment_count: 0,
        reactor_count: 2,
        preview_comments: [],
      }],
      error: null,
    });
    expect((await loadPostSocial(['p1'])).p1?.reactions).toEqual([{ kind: 'yummy', count: 1, mine: false }]);
  });

  it('誰按了的名單只留認得的', async () => {
    rpc.mockResolvedValueOnce({
      data: [
        { kind: 'yummy', person: 1, level: 'named', user_id: 'u1', display_name: '阿美' },
        { kind: 'from_the_future', person: 2, level: 'named', user_id: 'u2', display_name: '阿傑' },
      ],
      error: null,
    });
    expect((await loadReactors('p1')).map((r) => r.kind)).toEqual(['yummy']);
  });
});
