// 照片的校正與濾鏡（02 H〈編輯照片〉、04 ADR-06 第 6 點）。純函式：只算像素，不碰 DOM。
//
// 1. analyzePhoto：從整張照片的縮圖（400px）量出光的顏色與明暗，決定要校正多少。一張照片算一次。
// 2. buildFilter：校正＋風格合成「每個色版一條 256 格的曲線＋一個 3×3 色彩矩陣」。
// 3. applyFilter：套到任何尺寸的像素上；校正做滿，強度只調風格的濃淡。預覽和輸出用同一份結果，顏色才會一致。
//
// 不用 canvas 的 filter：iPhone 的 Safari 預設不支援。

import { DEFAULT_STRENGTH, PHOTO_FILTERS } from './photoEdit.ts';

// 濾鏡的名單與預設強度只在 photoEdit.ts 寫一份（那個檔很輕，發紀錄的頁面也會用到）；這裡轉出給運算與測試用
export { DEFAULT_STRENGTH, PHOTO_FILTERS };
export type PhotoFilter = (typeof PHOTO_FILTERS)[number];

export type Pixels = { data: Uint8ClampedArray; width: number; height: number };

// 校正的幅度與上限。光的顏色用自然對數表示：色溫 0.4 ＝ 紅和藍的比例差約 2.2 倍（線性光）
export type CorrectionParams = {
  whiteBalance: number; // 找到的偏色修掉幾成，0–1；留一點暖，食物比較好看
  maxCool: number; // 偏黃時最多往冷修多少
  maxWarm: number; // 偏藍時最多往暖修多少
  maxTint: number; // 偏綠、偏洋紅最多修多少
  maxExposure: number; // 太暗時最多提亮幾倍（線性光）
  shadowLift: number; // 中間調偏暗時補回幾成，0–1
};

// 風格：接在校正後面
export type StyleParams = {
  brightness: number; // 中間調的亮度：0 不變，正的變亮；黑和白不動
  contrast: number; // 0 不變，正的加強、負的變柔和
  warmth: number; // 正的變暖、負的變冷
  tint?: number; // 正的偏洋紅、負的偏綠
  fade?: number; // 把最黑的地方提高一點，0–0.1
  saturation: number; // 1 不變
};

// 看真實照片的對照圖選定的參數。風格選強烈的，使用者再用強度調淡。
// 要調整時用試色頁比較（/dev/filters.html，只在本機）
export const CORRECTION: CorrectionParams = {
  whiteBalance: 0.85, maxCool: 0.32, maxWarm: 0.15, maxTint: 0.2, maxExposure: 2, shadowLift: 0.6,
};
export const STYLES: Record<Exclude<PhotoFilter, 'original' | 'auto'>, StyleParams> = {
  bright: { brightness: 0.5, contrast: 0.4, warmth: 0.01, saturation: 1.12 },
  fresh: { brightness: 0.4, contrast: 0.15, warmth: -0.04, tint: -0.045, saturation: 1.25 },
  warm: { brightness: 0, contrast: 0.12, warmth: 0.27, saturation: 1.05 },
  rich: { brightness: 0.02, contrast: 0.25, warmth: 0.05, saturation: 1.4 },
};

export type PhotoAnalysis = {
  gains: [number, number, number]; // 白平衡：紅、綠、藍各乘幾倍（線性光，最小的是 1）
  exposure: number; // 線性光乘幾倍
  gamma: number; // 中間調的曲線，小於 1 變亮
  colorfulness: number; // 0–1，原本有多鮮豔；越鮮豔，風格加的飽和度越少
};

export type FilterTable = {
  identity: boolean; // 完全不改變照片
  corrected: [Float32Array, Float32Array, Float32Array]; // 只有校正、沒有風格：強度 0 的樣子
  curves: [Float32Array, Float32Array, Float32Array]; // 校正＋風格，強度 100 的樣子；0–255 → 0–255
  matrix: readonly number[]; // 3×3，一列一列排
};

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const ramp = (v: number, from: number, to: number) => clamp((v - from) / (to - from), 0, 1);
const smooth = (t: number) => t * t * (3 - 2 * t);
const luma = (r: number, g: number, b: number) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
const toLinear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const toSrgb = (v: number) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
const LINEAR = Float32Array.from({ length: 256 }, (_, i) => toLinear(i / 255));

// 提亮時不把亮部切平：到 0.85 之後慢慢收，1 還是 1
const KNEE = 0.85;
function gainWithShoulder(x: number, gain: number): number {
  if (gain <= 1 || x * gain <= KNEE) return x * gain;
  const start = KNEE / gain;
  return 1 - (1 - KNEE) * ((1 - x) / (1 - start)) ** ((gain * (1 - start)) / (1 - KNEE));
}

// 光的顏色：照片裡通常有東西是白的或灰的（盤子、飯、湯匙、反光）。
// 找出「最接近中性」的那一小群像素，它們的平均就是光的顏色。
// 有真的白盤子時，算出來是中性、就不修；整張都是紅燒肉、沒有白的東西時，找到的都很紅，就不敢修。
const NEUTRAL_SHARE = 0.14; // 看最接近中性的 14%
const BINS = 64;
const MAX_CHROMA = 1.3;

function findCast(samples: Uint8Array, count: number, brightLuma: number) {
  const weight = new Float64Array(BINS);
  const red = new Float64Array(BINS);
  const blue = new Float64Array(BINS);
  const square = new Float64Array(BINS);
  for (let i = 0; i < count * 3; i += 3) {
    const [r8, g8, b8] = [samples[i]!, samples[i + 1]!, samples[i + 2]!];
    // 太暗的雜訊多，不看
    const y = luma(r8, g8, b8) / 255;
    if (y < brightLuma * 0.35 || Math.min(r8, g8, b8) < 8) continue;
    const g = LINEAR[g8]!;
    const lr = Math.log(LINEAR[r8]! / g);
    const lb = Math.log(LINEAR[b8]! / g);
    const chroma = Math.hypot(lr, lb);
    if (chroma >= MAX_CHROMA) continue;
    // 越亮越可能是盤子這類白色的東西；過曝成全白的看不出光的顏色，只算一點點
    const w = (Math.min(r8, g8, b8) >= 250 ? 0.25 : 1) * y;
    const bin = Math.floor((chroma / MAX_CHROMA) * BINS);
    weight[bin]! += w;
    red[bin]! += lr * w;
    blue[bin]! += lb * w;
    square[bin]! += chroma * chroma * w;
  }
  const want = count * NEUTRAL_SHARE;
  let got = 0; // 像素數（加權）
  let r = 0;
  let b = 0;
  let sq = 0;
  for (let i = 0; i < BINS && got < want; i++) {
    if (weight[i] === 0) continue;
    const take = Math.min(1, (want - got) / weight[i]!);
    got += weight[i]! * take;
    r += red[i]! * take;
    b += blue[i]! * take;
    sq += square[i]! * take;
  }
  if (got === 0) return { warm: 0, green: 0, confidence: 0, white: 0 };
  r /= got;
  b /= got;
  // 可以參考的像素太少，或找到的顏色很紅（光很少這麼紅，多半是菜本身）：照片裡大概沒有白的東西
  const white = ramp(got / count, 0.01, 0.05) * (1 - smooth(ramp(r, 0.25, 0.6)));
  // 同一盞燈下的白，顏色會很集中；挑到的顏色很分散，是好幾種東西湊起來的（橘色桌巾、木桌、菜），不能當成光
  const size = Math.hypot(r, b);
  const spread = size === 0 ? 0 : Math.sqrt(Math.max(0, sq / got - size * size)) / size;
  const confidence = white * (1 - smooth(ramp(spread, 0.7, 1.3)));
  return { warm: (r - b) / 2, green: -(r + b) / 2, confidence, white };
}

// 很小的偏色不修；修的量有上限
const DEAD = 0.02;
function correctionAmount(cast: number, amount: number, maxPositive: number, maxNegative: number): number {
  const size = Math.max(0, Math.abs(cast) - DEAD) * amount;
  return cast > 0 ? Math.min(size, maxPositive) : -Math.min(size, maxNegative);
}

function percentile(histogram: Float64Array, share: number): number {
  let left = histogram.reduce((sum, v) => sum + v, 0) * share;
  for (let i = 0; i < 256; i++) {
    left -= histogram[i]!;
    if (left <= 0) return i / 255;
  }
  return 1;
}

const MAX_SAMPLES = 40_000;
const CENTER = 0.2; // 中間的範圍，照片寬高的比例
// 亮部、中間的部位至少要這麼亮。照片裡沒有白的東西時（滿版的紅燒）標準放低，免得把深色的菜當成太暗
const WHITE = [0.78, 0.93] as const;
const MIDDLE = [0.4, 0.5] as const;

// pixels 用整張照片的縮圖（400px 那一份），不要用裁切後的：裁切不能改變顏色
export function analyzePhoto({ data, width, height }: Pixels, params: CorrectionParams = CORRECTION): PhotoAnalysis {
  const total = width * height;
  // 間隔取樣；間隔和寬度不能整除，才不會只取到固定幾直行
  let step = Math.max(1, Math.ceil(total / MAX_SAMPLES));
  while (step > 1 && width % step === 0) step++;
  const samples = new Uint8Array(Math.ceil(total / step) * 3);
  const histogram = new Float64Array(256);
  // 量夠不夠亮時看最亮的那個色版：紅燒、番茄的亮度數值本來就低，不是照片太暗
  const peak = new Float64Array(256);
  // 中間的部位算得比較重：菜多半在中間，深色桌面不算「照片太暗」，逆光時背後的窗戶也不會蓋過菜
  const centered = new Float64Array(256);
  let count = 0;
  let colorful = 0;
  for (let p = 0; p < total; p += step) {
    const [r, g, b] = [data[p * 4]!, data[p * 4 + 1]!, data[p * 4 + 2]!];
    samples.set([r, g, b], count * 3);
    const y = luma(r, g, b);
    const max = Math.max(r, g, b);
    const dx = (p % width) / width - 0.5;
    const dy = Math.floor(p / width) / height - 0.5;
    histogram[Math.round(y)]!++;
    peak[max]!++;
    centered[Math.round((y + max) / 2)]! += Math.exp(-(dx * dx + dy * dy) / (2 * CENTER * CENTER));
    colorful += max - Math.min(r, g, b);
    count++;
  }
  if (count === 0) return { gains: [1, 1, 1], exposure: 1, gamma: 1, colorfulness: 0 };

  const bright = percentile(peak, 0.95);
  const middle = percentile(centered, 0.5);

  const cast = findCast(samples, count, percentile(histogram, 0.99));
  const amount = params.whiteBalance * cast.confidence;
  const warm = correctionAmount(cast.warm, amount, params.maxCool, params.maxWarm);
  const green = correctionAmount(cast.green, amount, params.maxTint, params.maxTint);
  // 反過來乘回去。最小的倍數調成 1：已經過曝的白才會還是白的
  const raw = [Math.exp(-warm + green), 1, Math.exp(warm + green)] as const;
  const floor = Math.min(...raw);
  const gains: PhotoAnalysis['gains'] = [raw[0] / floor, raw[1] / floor, raw[2] / floor];

  const whitePoint = WHITE[0] + (WHITE[1] - WHITE[0]) * cast.white;
  const middlePoint = MIDDLE[0] + (MIDDLE[1] - MIDDLE[0]) * cast.white;
  // 白的東西灰灰的：先整體提亮。看第 95 百分位，不看最亮的 1%，免得被反光騙了
  const exposure = bright < whitePoint ? clamp(toLinear(whitePoint) / toLinear(Math.max(bright, 0.05)), 1, params.maxExposure) : 1;
  // 中間調還是偏暗（逆光、深色桌面）：用曲線補一點；愈暗補愈多，亮度正常的不動
  const exposed = toSrgb(gainWithShoulder(toLinear(middle), exposure));
  const lift = (middlePoint - exposed) * params.shadowLift * smooth(ramp(middlePoint - exposed, 0, 0.2));
  // 白平衡只加不減，會順便變亮：扣回一半（黃光本來就吃掉一些亮度，不全扣）
  const gray = gains.map((g) => toSrgb(gainWithShoulder(toLinear(middle), g * exposure))) as PhotoAnalysis['gains'];
  const balanced = luma(...gray);
  const target = (exposed + balanced) / 2 + (exposed < middlePoint ? lift : 0);
  const ratio = Math.log(clamp(target, 0.02, 0.98)) / Math.log(clamp(balanced, 0.02, 0.98));
  const gamma = Math.abs(ratio - 1) < 1e-3 ? 1 : clamp(ratio, 0.6, 1.5);

  return { gains, exposure, gamma, colorfulness: ramp(colorful / count / 255, 0.15, 0.5) };
}

type Curves = FilterTable['curves'];
const IDENTITY = [1, 0, 0, 0, 1, 0, 0, 0, 1] as const;
const NO_CORRECTION: PhotoAnalysis = { gains: [1, 1, 1], exposure: 1, gamma: 1, colorfulness: 0 };

// 校正與風格合成一條曲線：先乘倍數（線性光），再調中間調、對比、暗部
function buildCurves({ gains, exposure, gamma }: PhotoAnalysis, style: StyleParams | null): Curves {
  const { brightness = 0, contrast = 0, warmth = 0, tint = 0, fade = 0 } = style ?? {};
  const power = gamma * 2 ** -brightness;
  const styleGains = [Math.exp(warmth + tint / 2), Math.exp(-tint / 2), Math.exp(-warmth + tint / 2)];
  const curve = (channel: 0 | 1 | 2) => {
    const gain = gains[channel] * exposure * styleGains[channel]!;
    return Float32Array.from({ length: 256 }, (_, i) => {
      let v = i / 255;
      if (gain !== 1) v = toSrgb(gainWithShoulder(toLinear(v), gain));
      v = clamp(v, 0, 1) ** power;
      v += contrast * (smooth(v) - v);
      return (fade + (1 - fade) * v) * 255;
    });
  };
  return [curve(0), curve(1), curve(2)];
}

export function buildFilter(
  analysis: PhotoAnalysis,
  filter: PhotoFilter,
  style: StyleParams | null = filter === 'original' || filter === 'auto' ? null : STYLES[filter],
): FilterTable {
  const corrected = buildCurves(filter === 'original' ? NO_CORRECTION : analysis, null);
  if (filter === 'original' || filter === 'auto' || !style) {
    const identity = corrected.every((c) => c.every((v, i) => Math.abs(v - i) < 0.01));
    return { identity, corrected, curves: corrected, matrix: IDENTITY };
  }

  // 本來就鮮豔的照片（番茄、辣油）少加一點飽和度，免得紅成一片
  const boost = style.saturation - 1;
  const saturation = 1 + (boost > 0 ? boost * (1 - 0.6 * analysis.colorfulness) : boost);
  const [lr, lg, lb] = [0.2126 * (1 - saturation), 0.7152 * (1 - saturation), 0.0722 * (1 - saturation)];
  const matrix = [lr + saturation, lg, lb, lr, lg + saturation, lb, lr, lg, lb + saturation];
  return { identity: false, corrected, curves: buildCurves(analysis, style), matrix };
}

// 直接改寫 data（RGBA）。校正一定做滿，strength 0–100 只決定風格的濃淡：
// 校正後的照片與強度 100 的結果線性混合，和畫面上「把強度 100 的結果用透明度疊在『自動』的結果上」是同一件事。
// 「原圖」與「自動」沒有風格，strength 沒有作用。
export function applyFilter(data: Uint8ClampedArray, { identity, corrected, curves, matrix }: FilterTable, strength = 100): void {
  if (identity) return;
  const mix = clamp(strength, 0, 100) / 100;
  const keep = 1 - mix;
  const [ar, ag, ab] = corrected;
  const [cr, cg, cb] = curves;
  const [m0, m1, m2, m3, m4, m5, m6, m7, m8] = matrix as [number, number, number, number, number, number, number, number, number];
  for (let i = 0; i < data.length; i += 4) {
    const r0 = data[i]!;
    const g0 = data[i + 1]!;
    const b0 = data[i + 2]!;
    const r = cr[r0]!;
    const g = cg[g0]!;
    const b = cb[b0]!;
    // 先夾在 0–255 再混合，結果才會和透明度疊圖一樣
    let r1 = m0 * r + m1 * g + m2 * b;
    let g1 = m3 * r + m4 * g + m5 * b;
    let b1 = m6 * r + m7 * g + m8 * b;
    r1 = r1 < 0 ? 0 : r1 > 255 ? 255 : r1;
    g1 = g1 < 0 ? 0 : g1 > 255 ? 255 : g1;
    b1 = b1 < 0 ? 0 : b1 > 255 ? 255 : b1;
    data[i] = ar[r0]! * keep + r1 * mix;
    data[i + 1] = ag[g0]! * keep + g1 * mix;
    data[i + 2] = ab[b0]! * keep + b1 * mix;
  }
}
