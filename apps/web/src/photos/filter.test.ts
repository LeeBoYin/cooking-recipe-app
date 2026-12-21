import { describe, expect, it } from 'vitest';
import { DAMAGES, SAMPLE_SCENES, damage, difference, sampleScene as drawScene, type DamageKind, type SampleScene } from '../../dev/samples.ts';
import { DEFAULT_STRENGTH, PHOTO_FILTERS, STYLES, analyzePhoto, applyFilter, buildFilter, type PhotoFilter, type Pixels } from './filter.ts';

// 測試照片一個像素一個像素畫，很慢（CI 上會逾時）：同一張只畫一次，每次給一份複製，改到也不影響別的測試
const drawn = new Map<string, Pixels>();
function sampleScene(scene: SampleScene, width = 320, height = 240): Pixels {
  const key = `${scene}-${width}x${height}`;
  const photo = drawn.get(key) ?? drawScene(scene, width, height);
  drawn.set(key, photo);
  return { ...photo, data: new Uint8ClampedArray(photo.data) };
}

function run(photo: Pixels, filter: PhotoFilter, strength = 100, analysis = analyzePhoto(photo)): Pixels {
  const data = new Uint8ClampedArray(photo.data);
  applyFilter(data, buildFilter(analysis, filter), strength);
  return { ...photo, data };
}

// 平均的紅、綠、藍
function average({ data }: Pixels) {
  const sum = [0, 0, 0];
  for (let i = 0; i < data.length; i += 4) for (let c = 0; c < 3; c++) sum[c]! += data[i + c]!;
  return sum.map((v) => v / (data.length / 4)) as [number, number, number];
}

const scenes = Object.keys(SAMPLE_SCENES) as SampleScene[];

function ramp(): Pixels {
  const data = new Uint8ClampedArray(256 * 64 * 4);
  for (let i = 0; i < data.length; i += 4) data.set([(i / 4) % 256, (i / 4) % 256, (i / 4) % 256, 255], i);
  return { data, width: 256, height: 64 };
}

describe('強度與原圖', () => {
  it('「原圖」和原本一模一樣', () => {
    const photo = damage(sampleScene('plate'), DAMAGES.yellowDark);
    for (const strength of [0, 50, 100]) expect(run(photo, 'original', strength).data).toEqual(photo.data);
  });

  it('校正不受強度影響：「自動」每個強度都一樣，風格的強度 0 就是「自動」', () => {
    const photo = damage(sampleScene('plate'), DAMAGES.yellowDark);
    const auto = run(photo, 'auto');
    expect(auto.data).not.toEqual(photo.data);
    expect(run(photo, 'auto', 0).data).toEqual(auto.data);
    for (const filter of ['bright', 'fresh', 'warm', 'rich'] as const) expect(run(photo, filter, 0).data).toEqual(auto.data);
  });

  it('風格的強度是「自動」與強度 100 的線性混合，和畫面上用透明度疊起來一樣', () => {
    const photo = damage(sampleScene('tomato'), DAMAGES.dark);
    const auto = run(photo, 'auto');
    for (const filter of PHOTO_FILTERS.filter((f) => f !== 'original')) {
      const full = run(photo, filter);
      const partial = run(photo, filter, 30);
      let worst = 0;
      for (let i = 0; i < photo.data.length; i++) {
        worst = Math.max(worst, Math.abs(partial.data[i]! - (auto.data[i]! * 0.7 + full.data[i]! * 0.3)));
      }
      expect(worst).toBeLessThanOrEqual(1);
    }
  });

  it('預覽的兩層疊圖（強度 0、10、50、77、100）和 applyFilter 用同樣的強度算出來一致，誤差只有四捨五入', () => {
    for (const scene of ['plate', 'tomato'] as const) {
      const photo = damage(sampleScene(scene), DAMAGES.yellowDark);
      const analysis = analyzePhoto(photo);
      const auto = run(photo, 'auto', 100, analysis);
      for (const filter of ['bright', 'fresh', 'warm', 'rich'] as const) {
        const top = run(photo, filter, 100, analysis);
        for (const strength of [0, 10, 50, 77, 100]) {
          const direct = run(photo, filter, strength, analysis);
          const alpha = strength / 100;
          let worst = 0;
          for (let i = 0; i < photo.data.length; i++) {
            if (i % 4 === 3) continue;
            // 畫面上：兩層各自是 8 位元的結果，上層用透明度疊在下層上，合成後再四捨五入
            const composite = Math.round(auto.data[i]! * (1 - alpha) + top.data[i]! * alpha);
            worst = Math.max(worst, Math.abs(direct.data[i]! - composite));
          }
          expect(worst, `${scene} ${filter} ${strength}`).toBeLessThanOrEqual(1);
        }
      }
    }
  });

  it('不動透明度', () => {
    const photo = sampleScene('plate');
    for (let i = 3; i < photo.data.length; i += 4) photo.data[i] = 128;
    expect(run(photo, 'rich').data.filter((_, i) => i % 4 === 3).every((v) => v === 128)).toBe(true);
  });
});

describe('自動校正', () => {
  it('中性的灰階不改', () => {
    const photo = ramp();
    expect(run(photo, 'auto').data).toEqual(photo.data);
  });

  it('本來就正常的照片幾乎不變', () => {
    for (const scene of ['plate', 'braisedBowl'] as const) {
      const photo = sampleScene(scene);
      expect(difference(run(photo, 'auto'), photo), scene).toBeLessThan(2);
    }
  });

  it.each(Object.keys(DAMAGES) as DamageKind[])('%s之後，校正完更接近原本', (kind) => {
    for (const scene of ['plate', 'braisedBowl', 'darkTable'] as const) {
      const good = sampleScene(scene);
      const bad = damage(good, DAMAGES[kind]);
      expect(difference(run(bad, 'auto'), good), scene).toBeLessThan(difference(bad, good) * 0.75);
    }
  });

  it('滿版的紅燒、番茄不會被校正成灰的', () => {
    for (const scene of ['braised', 'tomato'] as const) {
      const photo = sampleScene(scene);
      const [r, , b] = average(photo);
      const [r1, , b1] = average(run(photo, 'auto'));
      expect(r1 / b1, scene).toBeGreaterThan((r / b) * 0.85);
    }
  });

  it('滿版的紅燒、番茄本來就比較暗，不會被當成照片太暗而大幅提亮', () => {
    for (const scene of ['braised', 'tomato'] as const) {
      const photo = sampleScene(scene);
      expect(difference(run(photo, 'auto'), photo), scene).toBeLessThan(16);
    }
  });

  it('挑到的顏色很分散時（灰的、橘的混在一起）不當成光，修得比顏色一致時少', () => {
    const strongest = (gray: number) => {
      const data = new Uint8ClampedArray(100 * 100 * 4);
      for (let i = 0; i < 10_000; i++) {
        const color = i < gray ? [190, 190, 190] : i < 1600 ? [230, 190, 150] : [40, 38, 38];
        data.set([...color, 255], i * 4);
      }
      return Math.max(...analyzePhoto({ data, width: 100, height: 100 }).gains) - 1;
    };
    expect(strongest(0)).toBeGreaterThan(0.2);
    expect(strongest(800)).toBeLessThan(strongest(0) * 0.6);
  });

  it('白盤子灰灰的會提亮，而且不會被幾個反光點騙了', () => {
    const photo = damage(sampleScene('plate'), { gains: [0.7, 0.7, 0.7] });
    photo.data.fill(255, 0, 320 * 240 * 4 * 0.02);
    expect(analyzePhoto(photo).exposure).toBeGreaterThan(1.1);
  });

  it('再怎麼偏色、再怎麼暗，校正都有上限', () => {
    const extreme = damage(sampleScene('plate'), { gains: [0.05, 0.04, 0.01] });
    const { gains, exposure, gamma } = analyzePhoto(extreme);
    expect(Math.min(...gains)).toBe(1);
    expect(Math.max(...gains)).toBeLessThan(2.3);
    expect(exposure).toBeLessThanOrEqual(2);
    expect(gamma).toBeGreaterThanOrEqual(0.6);
  });

  it('過曝的白還是白的', () => {
    const photo = damage(sampleScene('plate'), DAMAGES.yellow);
    photo.data.fill(255, 0, 40);
    for (const filter of ['auto', 'bright', 'rich'] as const) {
      expect([...run(photo, filter).data.slice(0, 3)].every((v) => v >= 250), filter).toBe(true);
    }
  });

  it('全黑、全白、空的照片不會壞掉', () => {
    for (const value of [0, 255]) {
      const photo = { data: new Uint8ClampedArray(400).fill(value), width: 10, height: 10 };
      for (const filter of PHOTO_FILTERS) expect(run(photo, filter).data).toHaveLength(400);
      expect(run(photo, 'auto').data).toEqual(photo.data);
    }
    expect(analyzePhoto({ data: new Uint8ClampedArray(0), width: 0, height: 0 }).gamma).toBe(1);
  });
});

describe('風格', () => {
  const photo = sampleScene('plate');
  const auto = average(run(photo, 'auto'));

  it('明亮比較亮、暖色比較暖、清爽比較冷', () => {
    const [r, g, b] = auto;
    const bright = average(run(photo, 'bright'));
    const warm = average(run(photo, 'warm'));
    const fresh = average(run(photo, 'fresh'));
    expect(bright[1]).toBeGreaterThan(g + 5);
    expect(warm[0] / warm[2]).toBeGreaterThan(r / b);
    expect(fresh[0] / fresh[2]).toBeLessThan(r / b);
  });

  it('每條曲線都是越亮越亮，不會反轉', () => {
    for (const scene of scenes) {
      for (const kind of Object.keys(DAMAGES) as DamageKind[]) {
        const analysis = analyzePhoto(damage(sampleScene(scene), DAMAGES[kind]));
        for (const filter of PHOTO_FILTERS) {
          for (const curve of buildFilter(analysis, filter).curves) {
            expect(curve.every((v, i) => i === 0 || v >= curve[i - 1]! - 1e-3)).toBe(true);
          }
        }
      }
    }
  });

  it('本來就鮮豔的照片，飽和度加得比較少', () => {
    const base = { gains: [1, 1, 1] as [number, number, number], exposure: 1, gamma: 1 };
    const plain = buildFilter({ ...base, colorfulness: 0 }, 'rich').matrix[0]!;
    const vivid = buildFilter({ ...base, colorfulness: 1 }, 'rich').matrix[0]!;
    expect(vivid).toBeLessThan(plain);
    expect(plain).toBeLessThan(STYLES.rich.saturation);
  });
});

it('小圖與大圖分析出來的結果幾乎一樣', () => {
  const small = analyzePhoto(damage(sampleScene('plate', 400, 300), DAMAGES.yellowDark));
  const large = analyzePhoto(damage(sampleScene('plate', 1600, 1200), DAMAGES.yellowDark));
  small.gains.forEach((g, i) => expect(Math.abs(g - large.gains[i]!)).toBeLessThan(0.03));
  expect(Math.abs(small.gamma - large.gamma)).toBeLessThan(0.03);
}, 15_000); // 要畫一張 1600×1200 的測試照片，CI 上要好幾秒

it('1600×1200 的照片在一秒內算完', () => {
  const photo = sampleScene('plate', 1600, 1200);
  const thumb = sampleScene('plate', 400, 300);
  const t0 = performance.now();
  const table = buildFilter(analyzePhoto(thumb), 'rich');
  const t1 = performance.now();
  applyFilter(photo.data, table, DEFAULT_STRENGTH);
  const t2 = performance.now();
  console.log(`分析 400px：${(t1 - t0).toFixed(1)} ms；套用 1600×1200：${(t2 - t1).toFixed(1)} ms`);
  expect(t2 - t0).toBeLessThan(1000);
});
