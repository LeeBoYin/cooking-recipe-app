import type { PerfSample, TrackScreen } from '@zhusha/core';
import { describe, expect, it } from 'vitest';
import { createPerfSession, MAX_NAVS } from './session.ts';

function setup(opened: { screen: TrackScreen; feed: boolean } = { screen: 'home', feed: true }) {
  const sent: PerfSample[] = [];
  const asked: [number, number][] = [];
  const state = { inp: 120 as number | null, cls: 0.05 as number | null };
  let id = 0;
  const s = createPerfSession({
    opened,
    newId: () => `i${++id}`,
    emit: (x) => sent.push(x),
    slowest: (from, to) => (asked.push([from, to]), state.inp),
    shifted: () => state.cls,
  });
  const go = (at: number, from: TrackScreen, to: TrackScreen, auto = false) => s.handle({ type: 'go', at, from, to, auto });
  const ready = (screen: TrackScreen, at: number, dataAt: number, painted = at + 20) => s.handle({ type: 'ready', at, painted, dataAt, screen });
  return { s, sent, asked, state, go, ready, navs: () => sent.filter((x) => x.metric === 'nav') };
}

describe('開 App 到動態可用', () => {
  it('從打開算到動態畫出來，分成等資料與畫畫面', () => {
    const { ready, sent } = setup();
    ready('home', 1800, 1700, 1850);
    expect(sent).toEqual([{ id: 'i1', metric: 'app_ready', value: 1850, screen: 'home', source: 'cold', waitMs: 1700, paintMs: 150, cached: false }]);
    ready('home', 5000, 4900);
    expect(sent).toHaveLength(1);
  });

  it('打開的不是動態、停在登入或引導、進過背景、先換到別頁，都不算', () => {
    const other = setup({ screen: 'cook', feed: false });
    other.ready('cook', 900, 800);
    const login = setup();
    login.s.handle({ type: 'void', at: 100 });
    login.ready('home', 9000, 8900);
    const hidden = setup();
    hidden.s.handle({ type: 'hide', at: 100 });
    hidden.s.handle({ type: 'show', at: 60_000 });
    hidden.ready('home', 60_100, 60_050);
    expect([...other.sent, ...login.sent, ...hidden.sent]).toEqual([]);
    const left = setup();
    left.go(500, 'home', 'me');
    left.ready('home', 600, 550);
    expect(left.sent).toEqual([]);
  });
});

describe('換頁', () => {
  it('從按下算到真資料畫出來；資料比按下早到就是快取', () => {
    const { go, ready, navs } = setup();
    go(1000, 'home', 'cook');
    ready('cook', 1400, 1350, 1430);
    go(3000, 'cook', 'home');
    ready('home', 3030, 800, 3050);
    expect(navs()).toMatchObject([
      { screen: 'cook', source: 'nav', value: 430, waitMs: 350, paintMs: 80, cached: false },
      { screen: 'home', source: 'nav', value: 50, waitMs: 0, paintMs: 50, cached: true },
    ]);
  });

  it('還沒畫出來又換頁：只算最後那一次；前一頁晚到的記號不算', () => {
    const { go, ready, navs } = setup();
    go(1000, 'home', 'person');
    go(1200, 'person', 'person');
    ready('person', 1150, 1100, 1300); // 上一個人的頁面，比這次按下還早
    expect(navs()).toEqual([]);
    ready('home', 1400, 1350);
    expect(navs()).toEqual([]);
    ready('person', 1500, 1450, 1520);
    expect(navs()).toMatchObject([{ value: 320 }]);
  });

  it('等的時候進背景就作廢', () => {
    const { s, go, ready, navs } = setup();
    go(1000, 'home', 'mine');
    s.handle({ type: 'hide', at: 1100 });
    s.handle({ type: 'show', at: 50_000 });
    ready('mine', 50_100, 50_050);
    expect(navs()).toEqual([]);
  });

  it('程式自己的轉址接著原本那一次算', () => {
    const { go, ready, navs } = setup();
    go(1000, 'home', 'person');
    go(1050, 'person', 'me', true);
    ready('me', 1200, 1150, 1220);
    expect(navs()).toMatchObject([{ screen: 'me', value: 220 }]);
  });

  it('發紀錄裡換步驟不算換頁；不是主要畫面的不記；等太久的不記', () => {
    const { go, ready, navs } = setup();
    go(1000, 'home', 'record');
    ready('record', 1020, 0, 1030);
    go(5000, 'record', 'record');
    ready('record', 5020, 0);
    go(6000, 'record', 'settings');
    ready('settings', 6100, 0);
    go(7000, 'settings', 'me');
    ready('me', 70_000, 69_000);
    expect(navs()).toHaveLength(1);
  });

  it(`一次開 App 最多 ${MAX_NAVS} 次`, () => {
    const { s, go, ready, navs, sent } = setup();
    for (let i = 1; i <= MAX_NAVS + 10; i++) {
      go(i * 1000, 'me', 'me');
      ready('me', i * 1000 + 10, 0);
      s.drain();
    }
    expect(navs()).toHaveLength(MAX_NAVS);
    const total = sent.length;
    s.handle({ type: 'hide', at: 1e6 });
    s.handle({ type: 'show', at: 2e6 });
    s.handle({ type: 'hide', at: 3e6 });
    s.drain();
    expect(sent).toHaveLength(total);
  });
});

describe('待在畫面的期間', () => {
  const screens = (sent: PerfSample[]) => sent.filter((x) => x.metric.startsWith('screen_')).map((x) => [x.metric, x.screen, x.source, x.value]);

  it('離開時送最慢的互動與位移，回到前景另外算一段', () => {
    const { s, go, sent, asked } = setup();
    go(1000, 'home', 'mine');
    expect(screens(sent)).toEqual([]); // 按下的那次互動還沒有紀錄，等 drain
    expect(s.drain()).toBe(1000);
    s.handle({ type: 'hide', at: 2000 });
    s.handle({ type: 'show', at: 9000 });
    s.handle({ type: 'hide', at: 9500 });
    expect(s.drain()).toBe(Infinity);
    expect(asked).toEqual([[0, 1000], [1000, 2000], [9000, 9500]]);
    expect(screens(sent)).toEqual([
      ['screen_inp', 'home', 'cold', 120], ['screen_cls', 'home', 'cold', 0.05],
      ['screen_inp', 'mine', 'nav', 120], ['screen_cls', 'mine', 'nav', 0.05],
      ['screen_inp', 'mine', 'foreground', 120], ['screen_cls', 'mine', 'foreground', 0.05],
    ]);
  });

  it('沒有互動、瀏覽器不支援就不送；上一頁快取另外標', () => {
    const { s, sent, state } = setup();
    Object.assign(state, { inp: null, cls: null });
    s.handle({ type: 'hide', at: 10 });
    s.drain();
    expect(sent).toEqual([]);
    s.handle({ type: 'show', at: 20 });
    s.restored();
    state.cls = 0;
    s.handle({ type: 'hide', at: 30 });
    s.drain();
    expect(screens(sent)).toEqual([['screen_cls', 'home', 'bfcache', 0]]);
  });

  it('某個時間在哪個畫面', () => {
    const { s, go } = setup();
    go(1000, 'home', 'cook');
    expect([s.screenAt(0), s.screenAt(1000), s.screenAt(1001)]).toEqual(['home', 'home', 'cook']);
  });
});
