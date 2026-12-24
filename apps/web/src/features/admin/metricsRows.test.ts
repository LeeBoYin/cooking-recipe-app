import { TRACK_EVENTS } from '@zhusha/core';
import { describe, expect, it } from 'vitest';
import { STEPS } from '../onboarding/steps.ts';
import { FEATURE_ROWS, ONBOARDING_ROWS } from './metricsRows.ts';

describe('產品數據的列', () => {
  it('每一列讀的事件都在白名單裡', () => {
    for (const r of [...FEATURE_ROWS, ...ONBOARDING_ROWS]) {
      expect(Object.keys(TRACK_EVENTS)).toContain(r.metric.replace('event:', ''));
    }
  });

  it('分段的寫法過得了資料表的限制', () => {
    for (const r of [...FEATURE_ROWS, ...ONBOARDING_ROWS]) expect(r.segment).toMatch(/^[a-z_:]{0,32}$/);
  });

  it('引導的每一步都有開始與完成', () => {
    const segments: string[] = ONBOARDING_ROWS.map((r) => r.segment);
    for (const s of STEPS) {
      expect(segments).toContain(`step:${s}:start`);
      expect(segments).toContain(`step:${s}:complete`);
    }
  });
});
