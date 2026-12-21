// 用程式產生的測試照片（單元測試與試色頁共用）：不是真的菜，只用來確認方向對不對。
import type { Pixels } from '../src/photos/filter.ts';

type Rgb = readonly [number, number, number];

export const SAMPLE_SCENES = {
  plate: '白盤子上的青菜與肉',
  braised: '紅燒肉（滿版，沒有白色）',
  tomato: '番茄炒蛋（滿版，沒有白色）',
  braisedBowl: '白碗裡的紅燒肉',
  darkTable: '深色桌面',
} as const;
export type SampleScene = keyof typeof SAMPLE_SCENES;

// 固定的亂數，每次產生的都一樣
function random(seed: number) {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

type Blob = { x: number; y: number; r: number; color: Rgb };

export function sampleScene(scene: SampleScene, width = 320, height = 240): Pixels {
  const next = random(7);
  const blobs: Blob[] = [];
  const scatter = (count: number, spread: number, r: number, colors: Rgb[]) => {
    for (let i = 0; i < count; i++) {
      const angle = next() * Math.PI * 2;
      const distance = Math.sqrt(next()) * spread;
      blobs.push({
        x: 0.5 + (Math.cos(angle) * distance * height) / width, y: 0.5 + Math.sin(angle) * distance,
        r: r * (0.6 + next() * 0.8), color: colors[i % colors.length]!,
      });
    }
  };
  const meat: Rgb[] = [[122, 58, 30], [150, 78, 42], [96, 42, 22], [176, 100, 58]];
  let table: Rgb = [176, 142, 108];
  let plate: Rgb | null = [236, 236, 234];
  if (scene === 'plate') scatter(60, 0.26, 0.06, [[78, 132, 48], [112, 160, 66], ...meat]);
  if (scene === 'braisedBowl') scatter(60, 0.26, 0.07, meat);
  if (scene === 'darkTable') {
    table = [44, 38, 34];
    scatter(60, 0.26, 0.06, [[78, 132, 48], [214, 170, 90], ...meat]);
  }
  if (scene === 'braised') {
    plate = null;
    table = [104, 50, 28];
    scatter(260, 0.9, 0.09, meat);
  }
  if (scene === 'tomato') {
    plate = null;
    table = [190, 60, 34];
    scatter(260, 0.9, 0.09, [[204, 48, 30], [226, 84, 44], [240, 186, 70], [180, 36, 24]]);
  }

  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const u = x / width;
      const v = y / height;
      const dist = (cx: number, cy: number) => Math.hypot(((u - cx) * width) / height, v - cy);
      let color: Rgb = table;
      if (plate && dist(0.5, 0.5) < 0.4) color = plate;
      let shade = 1.04 - 0.16 * v;
      for (const b of blobs) {
        const d = dist(b.x, b.y) / b.r;
        if (d < 1) {
          color = b.color;
          shade = 1.12 - 0.4 * d * d;
        }
      }
      const noise = (next() - 0.5) * 8;
      const i = (y * width + x) * 4;
      for (let c = 0; c < 3; c++) data[i + c] = color[c]! * shade + noise;
      data[i + 3] = 255;
    }
  }
  return { data, width, height };
}

// 把正常的照片弄壞：線性光下各色版乘上倍數，像真的燈光與曝光不足
export type Damage = { gains: Rgb };
export const DAMAGES = {
  yellow: { label: '調黃', gains: [1, 0.88, 0.5] },
  green: { label: '調綠（燈管）', gains: [0.86, 1, 0.84] },
  dark: { label: '調暗', gains: [0.35, 0.35, 0.35] },
  yellowDark: { label: '調黃又調暗', gains: [0.45, 0.4, 0.23] },
} as const satisfies Record<string, Damage & { label: string }>;
export type DamageKind = keyof typeof DAMAGES;

export function damage({ data, width, height }: Pixels, { gains }: Damage): Pixels {
  const linear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  const srgb = (v: number) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
  const curves = gains.map((g) => Float32Array.from({ length: 256 }, (_, i) => srgb(Math.min(1, linear(i / 255) * g)) * 255));
  const out = new Uint8ClampedArray(data);
  for (let i = 0; i < out.length; i += 4) for (let c = 0; c < 3; c++) out[i + c] = curves[c]![out[i + c]!]!;
  return { data: out, width, height };
}

// 兩張照片平均每個色版差多少（0–255）
export function difference(a: Pixels, b: Pixels): number {
  let sum = 0;
  for (let i = 0; i < a.data.length; i += 4) for (let c = 0; c < 3; c++) sum += Math.abs(a.data[i + c]! - b.data[i + c]!);
  return sum / (a.width * a.height * 3);
}
