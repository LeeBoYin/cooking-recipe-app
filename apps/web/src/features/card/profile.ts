// 個人圖卡的純邏輯（02 L〈個人圖卡〉、17 第七節〈個人圖卡的成品〉）：每種款式各放哪些照片與菜名、放在哪。畫圖在 drawProfile.ts。
import { FOOTER_HEIGHT, NAME_HEIGHT, autoPick, cardInner, mosaicBoxes, type CollagePhoto } from './collage.ts';
import { GAP, type CardSize, type Rect } from './model.ts';

export type PhotoStyle = 'photos' | 'code' | 'menu';
// 不放照片的：插圖、大字
export type PlainStyle = 'art' | 'words';
export type ProfileStyle = PhotoStyle | PlainStyle;
const PLAIN_STYLES: readonly ProfileStyle[] = ['art', 'words'];
export const PROFILE_STYLES: readonly ProfileStyle[] = ['photos', 'code', 'menu', ...PLAIN_STYLES];
export const isPlain = (style: ProfileStyle): style is PlainStyle => PLAIN_STYLES.includes(style);
// 最多挑幾張。菜單挑的是要列的菜，照片只放前三張
export const PROFILE_MAX: Record<PhotoStyle, number> = { photos: 9, code: 3, menu: 8 };
const PHOTOS_BESIDE = 3;

export interface ProfileContent {
  // 實際用的款式：沒有照片可放時只能用不放照片的
  style: ProfileStyle;
  available: readonly ProfileStyle[];
  // 挑中的（菜單的菜名從這裡來）
  picked: CollagePhoto[];
  // 圖上看得到的照片
  shown: CollagePhoto[];
  // 菜單上的菜名，同名只列一次
  dishes: string[];
}

/** all 是自己全部的照片（新的在前）；自動挑只用好友看得到的，「只有自己」的要自己挑才會放 */
export function profileContent(
  style: ProfileStyle,
  all: readonly CollagePhoto[],
  privateCooks: ReadonlySet<string>,
  manual: readonly string[] | null,
  starred: ReadonlyMap<string, string>,
): ProfileContent {
  const byId = new Map(all.map((p) => [p.id, p]));
  const chosen = manual?.flatMap((id) => byId.get(id) ?? []) ?? [];
  const pool = all.filter((p) => !privateCooks.has(p.cookId));
  const has = chosen.length > 0 || pool.length > 0;
  const available = has ? PROFILE_STYLES : PLAIN_STYLES;
  const effective = available.includes(style) ? style : 'art';
  if (isPlain(effective)) return { style: effective, available, picked: [], shown: [], dishes: [] };
  const source = chosen.length > 0 ? chosen : autoPick(effective === 'menu' ? 'grid' : 'mosaic', pool, starred);
  const picked = source.slice(0, PROFILE_MAX[effective]);
  return {
    style: effective,
    available,
    picked,
    shown: effective === 'menu' ? picked.slice(0, PHOTOS_BESIDE) : picked,
    dishes: [...new Set(picked.map((p) => p.title.trim()))],
  };
}

// ── 成品上的位置 ──

export const AVATAR = 112;
export const BIG_AVATAR = 168;
export const CODE_BAR_HEIGHT = 136;
const MENU_HEADER = 156;
const MENU_PHOTO_WIDTH = 440;
const MENU_GAP = 40;
const MENU_ROW_MAX = 150;
const CODE_PHOTO_HEIGHT = 300;
// 代號那款中間那一塊（頭像到說明）的高度
export const CODE_BLOCK_HEIGHT = 640;
// 插圖那款：插圖最大的範圍，和整塊（插圖到說明）的高度
export const ART_BOX = { width: 620, height: 380 };
export const ART_BLOCK_HEIGHT = 900;

const evenly = (total: number, count: number, at: number) => {
  const each = Math.floor((total - GAP * (count - 1)) / count);
  return Array.from({ length: count }, (_, i) => ({ at: at + i * (each + GAP), size: i === count - 1 ? total - i * (each + GAP) : each }));
};

export interface ProfileFrames {
  photos: Rect[];
  // 代號那款照片下面的菜名；菜單的每一行
  names: Rect[];
  // 好友代號那一列（照片、菜單、大字），或中間那一塊（代號、插圖）
  code: Rect;
}

export function profileFrames(
  style: ProfileStyle,
  size: CardSize,
  photos: readonly { width: number; height: number }[],
  dishes: number,
  arrangement = 0,
): ProfileFrames {
  const inner = cardInner(size);
  const footerTop = inner.y + inner.height - FOOTER_HEIGHT;
  if (style === 'art') {
    const y = inner.y + Math.floor((footerTop - 28 - inner.y - ART_BLOCK_HEIGHT) / 2);
    return { photos: [], names: [], code: { x: inner.x, y, width: inner.width, height: ART_BLOCK_HEIGHT } };
  }
  if (style === 'code') {
    const height = CODE_PHOTO_HEIGHT;
    const top = footerTop - 28 - height - NAME_HEIGHT;
    // 一張、兩張時寬度照三張的，置中
    const each = Math.floor((inner.width - GAP * 2) / 3);
    const left = inner.x + Math.floor((inner.width - photos.length * each - GAP * Math.max(0, photos.length - 1)) / 2);
    const boxes = photos.map((_, i) => ({ x: left + i * (each + GAP), y: top, width: each, height }));
    return {
      photos: boxes,
      names: boxes.map((b) => ({ ...b, y: b.y + b.height + 8, height: NAME_HEIGHT - 8 })),
      code: { x: inner.x, y: inner.y + Math.floor((top - inner.y - CODE_BLOCK_HEIGHT) / 2), width: inner.width, height: CODE_BLOCK_HEIGHT },
    };
  }
  const code = { x: inner.x, y: footerTop - 28 - CODE_BAR_HEIGHT, width: inner.width, height: CODE_BAR_HEIGHT };
  if (style === 'words') return { photos: [], names: [], code };
  const top = inner.y + (style === 'menu' ? MENU_HEADER : AVATAR + 32);
  const area = { x: inner.x, y: top, width: inner.width, height: code.y - 32 - top };
  if (style === 'photos') return { photos: mosaicBoxes(photos, area, arrangement), names: [], code };
  const row = Math.min(MENU_ROW_MAX, Math.floor(area.height / Math.max(1, dishes)));
  return {
    photos: evenly(area.height, photos.length, area.y).map((c) => ({
      x: area.x + area.width - MENU_PHOTO_WIDTH,
      y: c.at,
      width: MENU_PHOTO_WIDTH,
      height: c.size,
    })),
    names: Array.from({ length: dishes }, (_, i) => ({ x: area.x, y: area.y + i * row, width: area.width - MENU_PHOTO_WIDTH - MENU_GAP, height: row })),
    code,
  };
}
