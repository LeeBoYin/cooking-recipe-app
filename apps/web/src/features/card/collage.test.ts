import { describe, expect, it } from 'vitest';
import {
  DAY_LABEL_WIDTH,
  MAX_PHOTOS,
  MIN_PHOTOS,
  MOSAICS,
  arrangementCount,
  availableRanges,
  autoPick,
  collagePhotos,
  compose,
  dateLine,
  editableIds,
  dayFrames,
  fileFor,
  fullBoxes,
  gridBoxes,
  gridRows,
  inRange,
  layoutAfterEdit,
  mosaicBoxes,
  mosaicFrames,
  photoArea,
  rangeStart,
  swapChoices,
  swapPhoto,
  unitFor,
  type CollagePhoto,
  type CookLite,
} from './collage.ts';
import { POLAROID_NAME_BAND, polaroidFrames, polaroidParts, type Polaroid } from './polaroid.ts';
import { CARD_PIXELS, type CardSize, type Rect } from './model.ts';

const cook = (id: string, version: string, on: string): CookLite => ({
  id,
  version_id: version,
  title: version,
  cooked_on: on,
  published_at: `${on}T12:00:00Z`,
});
// 一次做菜的 n 張照片
const shots = (c: CookLite, n = 1) =>
  Array.from({ length: n }, (_, i) => ({
    id: `${c.id}.${i}`,
    owner_id: c.id,
    sort_order: i,
    thumb_path: `${c.id}.${i}_t`,
    feed_path: `${c.id}.${i}_f`,
    storage_path: `${c.id}.${i}`,
    width: 1200,
    height: 1600,
  }));
const make = (cooks: CookLite[], counts: number | number[] = 1) =>
  collagePhotos(cooks, cooks.flatMap((c, i) => shots(c, typeof counts === 'number' ? counts : counts[i])));
const day = (n: number) => `2026-12-${String(n).padStart(2, '0')}`;
const none = new Map<string, string>();
const ids = (list: CollagePhoto[]) => list.map((p) => p.id);
const SIZES: CardSize[] = ['post', 'story'];

const inside = (box: Rect, area: Rect) => {
  expect(box.width).toBeGreaterThan(0);
  expect(box.height).toBeGreaterThan(0);
  expect(box.x).toBeGreaterThanOrEqual(area.x);
  expect(box.y).toBeGreaterThanOrEqual(area.y);
  expect(box.x + box.width).toBeLessThanOrEqual(area.x + area.width);
  expect(box.y + box.height).toBeLessThanOrEqual(area.y + area.height);
};
const noOverlap = (boxes: Rect[]) => {
  boxes.forEach((a, i) => {
    for (const b of boxes.slice(i + 1)) {
      const apart = a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y;
      expect(apart, `${JSON.stringify(a)} 疊到 ${JSON.stringify(b)}`).toBe(true);
    }
  });
};
// 排滿：蓋到區域的四個邊
const reachesEdges = (boxes: Rect[], area: Rect) => {
  expect(Math.min(...boxes.map((b) => b.x))).toBe(area.x);
  expect(Math.min(...boxes.map((b) => b.y))).toBe(area.y);
  expect(Math.max(...boxes.map((b) => b.x + b.width))).toBe(area.x + area.width);
  expect(Math.max(...boxes.map((b) => b.y + b.height))).toBe(area.y + area.height);
};

describe('範圍', () => {
  it('最近一個月是上個月的同一天，短月份停在月底；最近一週連今天共 7 天', () => {
    expect(rangeStart('month', '2026-12-24')).toBe('2026-11-24');
    expect(rangeStart('month', '2027-01-15')).toBe('2026-12-15');
    expect(rangeStart('month', '2026-03-31')).toBe('2026-02-28');
    expect(rangeStart('week', '2026-12-24')).toBe('2026-12-18');
    expect(rangeStart('week', '2027-01-03')).toBe('2026-12-28');
    expect(rangeStart('year', '2026-05-31')).toBe('2026-01-01');
    expect(rangeStart('all', '2026-05-31')).toBeNull();
  });

  it('沒有紀錄的、和更大的範圍一樣的不列；只剩全部時整排不出現', () => {
    const on = (...dates: string[]) => dates.map((cooked_on) => ({ cooked_on }));
    expect(availableRanges(on('2025-01-01', '2026-03-01', '2026-12-01', '2026-12-23'), '2026-12-24')).toEqual(['all', 'year', 'month', 'week']);
    // 全部都是今年、都在這個月：都和「全部」一樣
    expect(availableRanges(on('2026-12-23', '2026-12-24'), '2026-12-24')).toEqual([]);
    // 最近一週沒有紀錄；今年和全部一樣
    expect(availableRanges(on('2026-01-01', '2026-12-01'), '2026-12-24')).toEqual(['all', 'month']);
    expect(availableRanges(on('2026-01-01', '2026-12-01', '2025-01-01'), '2026-12-24')).toEqual(['all', 'year', 'month']);
    // 一月的「最近一個月」比「今年」多
    expect(availableRanges(on('2026-05-01', '2026-12-30', '2027-01-02'), '2027-01-03')).toEqual(['all', 'year', 'month']);
  });

  it('範圍內的照片', () => {
    const photos = make([cook('a', 'v1', '2025-03-01'), cook('b', 'v2', '2026-12-23')]);
    expect(ids(inRange(photos, 'year', '2026-12-24'))).toEqual(['b.0']);
    expect(inRange(photos, 'all', '2026-12-24')).toHaveLength(2);
  });

  it('日期那一行', () => {
    const cooks = [{ cooked_on: '2026-11-20' }, { cooked_on: '2026-11-03' }];
    expect(dateLine('all', cooks, '2026-12-24')).toEqual({ kind: 'since', year: 2026, month: 11, day: 3 });
    expect(dateLine('all', [], '2026-12-24')).toBeNull();
    expect(dateLine('year', cooks, '2026-12-24')).toEqual({ kind: 'year', year: 2026 });
    expect(dateLine('month', cooks, '2026-12-24')).toEqual({
      kind: 'span',
      from: { year: 2026, month: 11, day: 24 },
      to: { year: 2026, month: 12, day: 24 },
    });
  });
});

describe('collagePhotos', () => {
  it('新做的在前，同一次照原本的順序', () => {
    const cooks = [cook('a', 'v1', '2026-01-01'), cook('b', 'v2', '2026-02-01')];
    expect(ids(collagePhotos(cooks, [...shots(cooks[0]!, 2).reverse(), ...shots(cooks[1]!)]))).toEqual(['b.0', 'a.0', 'a.1']);
  });
});

describe('自動挑', () => {
  const cooks = [cook('a', 'v1', day(1)), cook('b', 'v1', day(5)), cook('c', 'v2', day(3))];

  it('每道菜的代表照先放，再用這些菜的其他照片輪流補', () => {
    const photos = make(cooks, 2);
    // v1 最新一次是 b，v2 是 c
    expect(ids(autoPick('mosaic', photos, none))).toEqual(['b.0', 'c.0', 'b.1', 'c.1', 'a.0', 'a.1']);
    expect(ids(autoPick('full', photos, none))).toEqual(['b.0', 'c.0', 'b.1']);
    expect(ids(autoPick('grid', photos, none))).toEqual(['b.0', 'c.0', 'b.1', 'c.1']);
  });

  it('標星的那次當代表照；標星的不在範圍裡就用最新一次', () => {
    const starred = new Map([['v1', 'a']]);
    expect(autoPick('full', make(cooks), starred)[0]?.cookId).toBe('a');
    expect(autoPick('full', inRange(make(cooks), 'week', day(9)), starred)[0]?.cookId).toBe('b');
  });

  it('照片不夠就補到沒有為止', () => {
    expect(autoPick('mosaic', make([cook('a', 'v1', day(1))], 2), none)).toHaveLength(2);
  });

  it('菜比建議張數多：格子放到上限，大小拼、滿版與拍立得只放建議的張數', () => {
    const many = make(Array.from({ length: 40 }, (_, i) => cook(`c${String(i).padStart(2, '0')}`, `v${i}`, day((i % 20) + 1))));
    expect(autoPick('grid', many, none)).toHaveLength(36);
    expect(autoPick('mosaic', many, none)).toHaveLength(6);
    expect(autoPick('full', many, none)).toHaveLength(3);
    expect(autoPick('polaroid', many, none)).toHaveLength(5);
  });
});

describe('版型放不放得了', () => {
  const photos = (n: number) => make([cook('a', 'v1', day(1))], n);
  it.each([
    [1, ['full']],
    [2, ['mosaic', 'full', 'days']],
    [3, ['mosaic', 'full', 'polaroid', 'days']],
    [4, ['mosaic', 'full', 'polaroid', 'days', 'grid']],
  ])('%i 張照片', (n, available) => {
    expect(compose('mosaic', photos(n), null, none).available).toEqual(available);
  });

  it('放不了時改用滿版', () => {
    expect(compose('mosaic', photos(1), null, none).layout).toBe('full');
    expect(compose('grid', photos(3), { ids: ['a.0', 'a.1'] }, none).layout).toBe('full');
  });

  it('版型選項看範圍裡有幾張，和自己挑了幾張無關', () => {
    expect(compose('full', photos(4), { ids: ['a.2'] }, none).available).toEqual(['mosaic', 'full', 'polaroid', 'days', 'grid']);
  });

  it('切到挑得不夠的版型：照自動挑的順序補到至少張數，自己挑的排前面；換回去還是原本那幾張', () => {
    const all = photos(8);
    const manual = { ids: ['a.5', 'a.1'] };
    const grid = compose('grid', all, manual, none);
    expect(grid.layout).toBe('grid');
    expect(ids(grid.placed)).toEqual(['a.5', 'a.1', 'a.0', 'a.2']);
    expect(ids(compose('full', all, manual, none).placed)).toEqual(['a.5', 'a.1']);
    expect(ids(compose('days', all, { ids: ['a.5'] }, none).placed)).toEqual(['a.5', 'a.0']);
    // 在補過的版型換、拿掉時，改的是圖上看到的這幾張
    expect(editableIds(manual, grid.placed)).toEqual(['a.5', 'a.1', 'a.0', 'a.2']);
    expect(editableIds({ ids: ['a.5', 'a.1'] }, [])).toEqual(['a.5', 'a.1']);
  });

  it('拿掉、挑完不到至少張數就改用滿版', () => {
    expect(layoutAfterEdit('grid', 3)).toBe('full');
    expect(layoutAfterEdit('grid', 4)).toBe('grid');
    expect(layoutAfterEdit('mosaic', 1)).toBe('full');
  });

  it('自己挑的超過上限時先不顯示，換回大的版型還在', () => {
    const all = photos(10);
    const manual = { ids: ids(all) };
    expect(compose('full', all, manual, none).placed).toHaveLength(4);
    expect(compose('grid', all, manual, none).placed).toHaveLength(10);
  });

  it('挑的照片不見了就當沒挑', () => {
    expect(compose('full', photos(3), { ids: ['x'] }, none).placed).toHaveLength(3);
  });
});

describe('日子', () => {
  const dates = (n: number, of: (i: number) => string) => Array.from({ length: n }, (_, i) => of(i));

  it('不超過 6 天一天一列；不超過兩個月份一週一列；再多一個月一列', () => {
    expect(unitFor(dates(6, (i) => day(i + 1)))).toBe('day');
    expect(unitFor(dates(7, (i) => day(i + 1)))).toBe('week');
    expect(unitFor([...dates(6, (i) => day(i + 1)), '2026-11-30'])).toBe('week');
    expect(unitFor([...dates(6, (i) => day(i + 1)), '2026-11-30', '2026-10-01'])).toBe('month');
  });

  it('一天一列：新的在上，同一道菜再做一次也出現', () => {
    const { rows, placed } = compose('days', make([cook('a', 'v1', day(1)), cook('b', 'v1', day(3))]), null, none);
    expect(rows?.map((r) => [r.from, ids(r.photos)])).toEqual([
      [day(3), ['b.0']],
      [day(1), ['a.0']],
    ]);
    expect(ids(placed)).toEqual(['b.0', 'a.0']);
  });

  it('一週一列從星期一開始', () => {
    const cooks = dates(8, (i) => day(14 + i)).map((d, i) => cook(`c${i}`, `v${i}`, d));
    const { rows, unit } = compose('days', make(cooks), null, none);
    expect(unit).toBe('week');
    expect(rows?.map((r) => [r.from, r.to])).toEqual([
      [day(21), day(27)],
      [day(14), day(20)],
    ]);
  });

  it('一個月一列，超過 6 列放最近的 6 列，最多 18 張', () => {
    const cooks = dates(8, (i) => `2026-0${i + 1}-05`).map((d, i) => cook(`c${i}`, `v${i}`, d));
    const { rows, placed, unit } = compose('days', make(cooks, 5), null, none);
    expect(unit).toBe('month');
    expect(rows?.map((r) => r.key)).toEqual(['2026-08', '2026-07', '2026-06', '2026-05', '2026-04', '2026-03']);
    expect(rows?.every((r) => r.photos.length === 3)).toBe(true);
    expect(placed).toHaveLength(18);
  });

  it('一列最多 4 張：先放不同的菜，再放同一道菜的另一次，最後是其他照片', () => {
    const cooks = [cook('a', 'v1', day(1)), cook('b', 'v1', day(1)), cook('c', 'v2', day(1))];
    const { rows } = compose('days', make(cooks, 3), null, none);
    // 同一天：c、b、a（編號大的算比較新）
    expect(ids(rows![0]!.photos)).toEqual(['c.0', 'b.0', 'a.0', 'c.1']);
  });

  it('自己挑的照日期排，列裡照挑的順序', () => {
    const photos = make([cook('a', 'v1', day(1)), cook('b', 'v2', day(3))], 2);
    const { rows } = compose('days', photos, { ids: ['a.1', 'b.1', 'a.0'] }, none);
    expect(rows?.map((r) => ids(r.photos))).toEqual([['b.1'], ['a.1', 'a.0']]);
  });

  it('換過、拿掉過時列的長度照原本的', () => {
    const photos = make([cook('a', 'v1', day(1)), cook('b', 'v2', day(2))]);
    expect(compose('days', photos, { ids: ids(photos), unit: 'week' }, none).unit).toBe('week');
  });

  it('點圖只能換成同一列、還沒在圖上的照片', () => {
    const photos = make([cook('a', 'v1', day(1)), cook('b', 'v2', day(3)), cook('c', 'v1', day(3))], 3);
    const composition = compose('days', photos, null, none);
    const current = composition.placed[0]!;
    const choices = swapChoices(current, photos, composition);
    expect(choices[0]).toBe(current);
    expect(choices.every((p) => p.cookedOn === current.cookedOn)).toBe(true);
    expect(choices.slice(1).some((p) => composition.placed.includes(p))).toBe(false);
  });
});

describe('換照片', () => {
  it('同一道菜的排在前面', () => {
    const photos = make([cook('a', 'v1', day(3)), cook('b', 'v2', day(2)), cook('c', 'v1', day(1))]);
    const composition = compose('full', photos, null, none);
    expect(ids(swapChoices(photos[2]!, photos, composition))).toEqual(['c.0', 'a.0', 'b.0']);
  });

  it('換成沒在圖上的就換掉，已經在圖上的互換位置', () => {
    expect(swapPhoto(['a', 'b', 'c'], 'b', 'x')).toEqual(['a', 'x', 'c']);
    expect(swapPhoto(['a', 'b', 'c'], 'c', 'a')).toEqual(['c', 'b', 'a']);
    expect(swapPhoto(['a', 'b'], 'a', 'a')).toEqual(['a', 'b']);
  });

  it('拿掉後其他照片重新排滿，不自動補', () => {
    const photos = make([cook('a', 'v1', day(1))], 8);
    const before = compose('mosaic', photos, null, none).placed;
    const rest = ids(before).slice(1);
    expect(ids(compose('mosaic', photos, { ids: rest }, none).placed)).toEqual(rest);
  });
});

describe('版面', () => {
  const ratios = [3 / 4, 1, 4 / 3, 4 / 5, 16 / 9];
  const sample = (n: number, shift: number) => Array.from({ length: n }, (_, i) => ({ width: 1000 * ratios[(i + shift) % ratios.length]!, height: 1000 }));

  it('放照片的區域在圖裡', () => {
    for (const size of SIZES) {
      for (const layout of ['mosaic', 'full', 'polaroid', 'days', 'grid'] as const) {
        inside(photoArea(layout, size), { x: 0, y: 0, ...CARD_PIXELS[size] });
      }
    }
  });

  it.each(SIZES)('大小拼（%s）：每種張數、每個排法都排滿不重疊，第一張最大且至少三分之一', (size) => {
    const area = photoArea('mosaic', size);
    for (let n = 2; n <= MAX_PHOTOS.mosaic; n += 1) {
      expect(MOSAICS[n]!.length).toBeGreaterThanOrEqual(2);
      for (const node of MOSAICS[n]!) {
        const boxes = mosaicFrames(node, area);
        expect(boxes).toHaveLength(n);
        boxes.forEach((b) => inside(b, area));
        noOverlap(boxes);
        reachesEdges(boxes, area);
        const sizes = boxes.map((b) => b.width * b.height);
        expect(sizes[0]).toBe(Math.max(...sizes));
        expect(sizes[0]! / (area.width * area.height)).toBeGreaterThanOrEqual(1 / 3);
      }
    }
  });

  it('大小拼挑裁掉最少的排法', () => {
    const area = photoArea('mosaic', 'post');
    // 都是很寬的照片：上下切；都是很高的：左右切
    const wide = mosaicBoxes([{ width: 1600, height: 900 }, { width: 1600, height: 900 }], area);
    const tall = mosaicBoxes([{ width: 900, height: 1600 }, { width: 900, height: 1600 }], area);
    expect(wide[0]?.width).toBe(area.width);
    expect(tall[0]?.height).toBe(area.height);
    for (let n = 2; n <= 9; n += 1) expect(mosaicBoxes(sample(n, n), area)).toHaveLength(n);
  });

  it.each(SIZES)('滿版（%s）：1～4 張貼齊邊、不重疊', (size) => {
    const area = photoArea('full', size);
    expect(area).toMatchObject({ x: 0, y: 0, width: 1080 });
    for (let n = 1; n <= MAX_PHOTOS.full; n += 1) {
      for (const arrangement of [0, 1]) {
        const boxes = fullBoxes(n, area, arrangement);
        expect(boxes).toHaveLength(n);
        boxes.forEach((b) => inside(b, area));
        noOverlap(boxes);
        reachesEdges(boxes, area);
        // 第一張一直是最大的
        expect(boxes[0]!.width * boxes[0]!.height).toBe(Math.max(...boxes.map((b) => b.width * b.height)));
      }
    }
  });

  it.each(SIZES)('格子（%s）：4～36 張都排滿不重疊，各排張數最多差 1、少的在上', (size) => {
    const area = photoArea('grid', size);
    for (let n = MIN_PHOTOS.grid; n <= MAX_PHOTOS.grid; n += 1) {
      for (let arrangement = 0; arrangement < gridRows(n, area).length; arrangement += 1) {
      const { boxes, names } = gridBoxes(n, area, arrangement);
      expect(boxes, `${n} 張`).toHaveLength(n);
      boxes.forEach((b) => inside(b, area));
      noOverlap([...boxes, ...(names ?? [])]);
      expect(names !== null).toBe(n <= 9);
      names?.forEach((b) => inside(b, area));
      reachesEdges([...boxes, ...(names ?? [])], area);
      const rows = [...new Set(boxes.map((b) => b.y))].map((y) => boxes.filter((b) => b.y === y));
      const counts = rows.map((row) => row.length);
      expect(counts, `${n} 張`).toEqual([...counts].sort((a, b) => a - b));
      expect(counts.at(-1)! - counts[0]!, `${n} 張`).toBeLessThanOrEqual(1);
      for (const row of rows) {
        expect(row[0]!.x).toBe(area.x);
        expect(row.at(-1)!.x + row.at(-1)!.width).toBe(area.x + area.width);
      }
      const heights = boxes.map((b) => b.height);
      // 除不盡的那幾個像素算在最後一排
      expect(Math.max(...heights) - Math.min(...heights), `${n} 張`).toBeLessThan(rows.length);
      }
    }
  });

  it('格子：少的那一排放上面（直式貼文 7 張是 3＋4、17 張是 4＋4＋4＋5）', () => {
    const counts = (n: number) => {
      const { boxes } = gridBoxes(n, photoArea('grid', 'post'));
      return [...new Set(boxes.map((b) => b.y))].map((y) => boxes.filter((b) => b.y === y).length);
    };
    expect(counts(7)).toEqual([3, 4]);
    expect(counts(17)).toEqual([4, 4, 4, 5]);
  });

  it.each(SIZES)('日子（%s）：1～6 列、每列 1～4 張都在區域裡，列高相同', (size) => {
    const area = photoArea('days', size);
    for (let rows = 1; rows <= 6; rows += 1) {
      for (let count = 1; count <= 4; count += 1) {
        const frames = dayFrames(Array.from({ length: rows }, () => count), area);
        const boxes = frames.flatMap((f) => f.boxes);
        boxes.forEach((b) => inside(b, area));
        noOverlap(boxes);
        expect(Math.max(...boxes.map((b) => b.y + b.height))).toBe(area.y + area.height);
        for (const f of frames) {
          expect(f.boxes[0]!.x).toBe(area.x + DAY_LABEL_WIDTH);
          expect(Math.abs(f.label.height - frames[0]!.label.height)).toBeLessThan(rows);
          // 一張的列最寬是高的 2 倍；兩張以上排滿整個寬度
          if (count === 1) expect(f.boxes[0]!.width).toBeLessThanOrEqual(f.boxes[0]!.height * 2);
          else expect(f.boxes.at(-1)!.x + f.boxes.at(-1)!.width).toBe(area.x + area.width);
          if (f.name) inside(f.name, area);
        }
      }
    }
  });

  it('一列一張放不滿時靠左，右邊寫菜名', () => {
    const [first] = dayFrames([1, 1, 1, 1, 1, 1], photoArea('days', 'post'));
    expect(first!.boxes[0]!.width).toBe(first!.boxes[0]!.height * 2);
    expect(first!.name).not.toBeNull();
    expect(dayFrames([1], photoArea('days', 'post'))[0]!.name).toBeNull();
  });
});

type Point = { x: number; y: number };
// box 繞 center（預設是自己的中心）轉 angle 度後的四個角
const corners = (box: { x: number; y: number; width: number; height: number }, angle: number, center?: Point): Point[] => {
  const c = center ?? { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const rad = (angle * Math.PI) / 180;
  return [
    [box.x, box.y],
    [box.x + box.width, box.y],
    [box.x + box.width, box.y + box.height],
    [box.x, box.y + box.height],
  ].map(([x, y]) => ({
    x: c.x + (x! - c.x) * Math.cos(rad) - (y! - c.y) * Math.sin(rad),
    y: c.y + (x! - c.x) * Math.sin(rad) + (y! - c.y) * Math.cos(rad),
  }));
};
// 兩個凸四邊形有沒有重疊（分離軸）
const overlaps = (a: readonly Point[], b: readonly Point[]) =>
  [a, b].every((poly) =>
    poly.every((p, i) => {
      const q = poly[(i + 1) % poly.length]!;
      const span = (points: readonly Point[]) => points.map((v) => v.x * (q.y - p.y) + v.y * (p.x - q.x));
      const [sa, sb] = [span(a), span(b)];
      return Math.max(...sa) > Math.min(...sb) && Math.max(...sb) > Math.min(...sa);
    }),
  );
// card 的照片與菜名有沒有被 other 的相片蓋到（菜名下面的白邊可以蓋到）
const covers = (other: Polaroid, card: Polaroid) => {
  const box = card.card;
  const { photo } = polaroidParts(box);
  const content = { ...photo, height: box.y + box.height - POLAROID_NAME_BAND + 52 - photo.y };
  const center = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  return overlaps(corners(other.card, other.angle), corners(content, card.angle, center));
};
// 轉過之後的相片框之間，橫貫整個照片區、沒有任何相片的空白帶最寬多少（不算最外圍）
const widestBand = (cards: readonly Polaroid[], axis: 'x' | 'y') => {
  const spans = cards
    .map((c) => {
      const values = corners(c.card, c.angle).map((p) => p[axis]);
      return [Math.min(...values), Math.max(...values)] as const;
    })
    .sort((a, b) => a[0] - b[0]);
  let end = spans[0]![1];
  let widest = 0;
  for (const [from, to] of spans) {
    widest = Math.max(widest, from - end);
    end = Math.max(end, to);
  }
  return widest;
};

describe('換排法', () => {
  it.each(SIZES)('拍立得（%s）：每種張數、排法都在區域裡，不蓋到別張的照片與菜名', (size) => {
    const area = photoArea('polaroid', size);
    for (let n = MIN_PHOTOS.polaroid; n <= MAX_PHOTOS.polaroid; n += 1) {
      const seen = new Set<string>();
      for (let arrangement = 0; arrangement < arrangementCount('polaroid', n, size); arrangement += 1) {
        const cards = polaroidFrames(n, size, area, arrangement);
        const name = `${n} 張第 ${arrangement} 種`;
        expect(cards, name).toHaveLength(n);
        for (const card of cards) {
          for (const p of corners(card.card, card.angle)) {
            expect(p.x, name).toBeGreaterThanOrEqual(area.x - 1);
            expect(p.x, name).toBeLessThanOrEqual(area.x + area.width + 1);
            expect(p.y, name).toBeGreaterThanOrEqual(area.y - 1);
            expect(p.y, name).toBeLessThanOrEqual(area.y + area.height + 1);
          }
          const { photo, name: label } = polaroidParts(card.card);
          expect(photo.width, name).toBe(photo.height);
          expect(photo.width, name).toBeGreaterThanOrEqual(240);
          inside(label, card.card);
          expect(Math.abs(card.angle), name).toBeGreaterThanOrEqual(2);
          expect(Math.abs(card.angle), name).toBeLessThanOrEqual(6);
        }
        cards.forEach((a, i) => cards.forEach((b, j) => i !== j && expect(covers(a, b), `${name}：${i} 蓋到 ${j}`).toBe(false)));
        // 左右交錯
        cards.slice(1).forEach((c, i) => expect(Math.sign(c.angle), name).toBe(-Math.sign(cards[i]!.angle)));
        seen.add(JSON.stringify(cards));
      }
      // 每種排法不一樣
      expect(seen.size).toBe(arrangementCount('polaroid', n, size));
    }
  });

  it.each(SIZES)('拍立得（%s）：4～6 張沒有橫貫或直貫整張圖、超過 40px 的空白帶', (size) => {
    const area = photoArea('polaroid', size);
    for (const n of [4, 5, 6]) {
      for (const arrangement of [0, 1]) {
        const cards = polaroidFrames(n, size, area, arrangement);
        for (const axis of ['x', 'y'] as const) {
          expect(widestBand(cards, axis), `${n} 張第 ${arrangement} 種 ${axis}`).toBeLessThanOrEqual(40);
        }
      }
    }
  });

  it.each(SIZES)('拍立得（%s）：兩種排法看得出不同', (size) => {
    const area = photoArea('polaroid', size);
    for (let n = MIN_PHOTOS.polaroid; n <= MAX_PHOTOS.polaroid; n += 1) {
      const [a, b] = [0, 1].map((v) => polaroidFrames(n, size, area, v).map((c) => c.card));
      // 同一張照片在兩種排法裡移動或變大多少，至少有一張差很多
      const moved = a!.map((card, i) => Math.hypot(card.x - b![i]!.x, card.y - b![i]!.y) + Math.abs(card.width - b![i]!.width));
      expect(Math.max(...moved), `${n} 張`).toBeGreaterThanOrEqual(60);
    }
  });

  it('大小拼、滿版、格子：換一種就不一樣，換完一輪回到第一種', () => {
    const area = photoArea('mosaic', 'post');
    const photos = Array.from({ length: 5 }, () => ({ width: 800, height: 600 }));
    const total = arrangementCount('mosaic', 5, 'post');
    const all = Array.from({ length: total }, (_, i) => JSON.stringify(mosaicBoxes(photos, area, i)));
    expect(new Set(all).size).toBe(total);
    expect(JSON.stringify(mosaicBoxes(photos, area, total))).toBe(all[0]);
    expect(fullBoxes(3, area, 1)).not.toEqual(fullBoxes(3, area, 0));
    const grid = photoArea('grid', 'post');
    expect(gridRows(7, grid).length).toBeGreaterThan(1);
    expect(gridBoxes(7, grid, 1)).not.toEqual(gridBoxes(7, grid, 0));
  });

  it('只有一種排法時不換', () => {
    expect(arrangementCount('days', 12, 'post')).toBe(1);
    expect(arrangementCount('full', 1, 'post')).toBe(1);
    expect(arrangementCount('full', 2, 'post')).toBe(2);
    expect(arrangementCount('grid', 4, 'post')).toBe(1);
  });
});

describe('fileFor', () => {
  const photo = make([cook('a', 'v1', day(1))])[0]!;
  it('格子小用 400px，一般用 1080px，滿版的大圖用最大的', () => {
    expect(fileFor(photo, { x: 0, y: 0, width: 200, height: 200 }, 'grid')).toBe(photo.thumb);
    expect(fileFor(photo, { x: 0, y: 0, width: 600, height: 600 }, 'mosaic')).toBe(photo.feed);
    expect(fileFor(photo, { x: 0, y: 0, width: 1080, height: 1150 }, 'full')).toBe(photo.full);
    expect(fileFor(photo, { x: 0, y: 0, width: 952, height: 950 }, 'mosaic')).toBe(photo.feed);
  });
});
