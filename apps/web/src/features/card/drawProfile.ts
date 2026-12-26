// 在手機上用 Canvas 畫個人圖卡（17 第七節〈個人圖卡的成品〉）。字、照片、字標和料理足跡用同一套畫法。
import { feedArt, friendsArt, potArt, spoonsArt, type ArtPaths } from '../shell/illustrations/paths.ts';
import { fileFor, type CollagePhoto } from './collage.ts';
import { BRAND, INK, MUTED, canvasFor, fitFont, font, footer, line, oneLine, photo, toJpeg, underline, type PhotoSource } from './draw.ts';
import { loadCardFont } from './font.ts';
import type { CardSize, Rect } from './model.ts';
import { ART_BOX, AVATAR, BIG_AVATAR, profileFrames, type ProfileStyle } from './profile.ts';

const AVATAR_BG = '#FBE9E4';
const AVATAR_INK = '#C2402A';
// 「插圖」再點一次換下一張：碰杯、鍋子、兩碗飯、兩支湯匙
export const CARD_ART: readonly ArtPaths[] = [friendsArt, potArt, feedArt, spoonsArt];
const DOTTED = '#CCCCCC';

export interface ProfileCard {
  style: ProfileStyle;
  size: CardSize;
  arrangement: number;
  name: string;
  // 圖上最大的那行字（名片那款是名字）
  title: string;
  code: string;
  shown: CollagePhoto[];
  dishes: string[];
  // 「我在煮啥的好友代號」、名字下面的一句、怎麼加入的兩行
  codeLabel: string;
  // 「大字」的兩行
  slogan: [string, string];
  invite: string;
  how: [string, string];
  host: string;
  // 大頭貼；沒有或載不到是 null，改畫名字的第一個字
  avatar: () => Promise<PhotoSource | null>;
  load: (path: string) => Promise<PhotoSource>;
}

function avatar(ctx: CanvasRenderingContext2D, image: PhotoSource | null, name: string, x: number, y: number, size: number) {
  ctx.save();
  ctx.beginPath();
  ctx.arc(x + size / 2, y + size / 2, size / 2, 0, Math.PI * 2);
  ctx.clip();
  if (image) {
    const side = Math.min(image.width, image.height);
    ctx.drawImage(image, (image.width - side) / 2, (image.height - side) / 2, side, side, x, y, size, size);
  } else {
    ctx.fillStyle = AVATAR_BG;
    ctx.fillRect(x, y, size, size);
    font(ctx, size / 2);
    line(ctx, Array.from(name)[0] ?? '', x + size / 2, y, size, AVATAR_INK, 'center');
  }
  ctx.restore();
}

// 插圖等比例放進框裡，置中
function artwork(ctx: CanvasRenderingContext2D, art: ArtPaths, box: Rect) {
  const [left, top, width, height] = art.box;
  const scale = Math.min(box.width / width, box.height / height);
  ctx.save();
  ctx.translate(box.x + (box.width - width * scale) / 2, box.y + (box.height - height * scale) / 2);
  ctx.scale(scale, scale);
  ctx.translate(-left, -top);
  // 圖上的線一樣粗，和手繪底線一致
  ctx.lineWidth = 8 / scale;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = INK;
  for (const d of art.ink) ctx.stroke(new Path2D(d));
  ctx.strokeStyle = BRAND;
  ctx.stroke(new Path2D(art.brand));
  ctx.restore();
}

// 芫荽的 9 看起來像小寫的 q，抄代號時會打成 Q：改用倒過來的 6
function upsideDownSix(ctx: CanvasRenderingContext2D, x: number, y: number, height: number) {
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  const m = ctx.measureText('6');
  ctx.save();
  // 繞著字的正中間轉，轉完上下緣和原本的 6 一樣高
  ctx.translate(x + m.width / 2, y + height / 2 + (m.actualBoundingBoxDescent - m.actualBoundingBoxAscent) / 2);
  ctx.rotate(Math.PI);
  ctx.fillStyle = INK;
  ctx.fillText('6', -m.width / 2, (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2);
  ctx.restore();
}

// 代號一個字一個字畫，字距拉開才好抄。回傳整串的寬度
function spelled(ctx: CanvasRenderingContext2D, code: string, px: number, gap: number, at: (width: number) => number, y: number, height: number) {
  font(ctx, px);
  const chars = [...code];
  const widths = chars.map((c) => ctx.measureText(c === '9' ? '6' : c).width);
  const total = widths.reduce((a, b) => a + b, 0) + gap * (chars.length - 1);
  let x = at(total);
  chars.forEach((c, i) => {
    if (c === '9') upsideDownSix(ctx, x, y, height);
    else line(ctx, c, x, y, height, INK);
    x += widths[i]! + gap;
  });
  return total;
}

export async function drawProfileCard(card: ProfileCard): Promise<{ blob: Blob; photos: { id: string; rect: Rect }[] }> {
  const [first, second] = card.how;
  await loadCardFont([card.name, card.title, card.code, '6', card.codeLabel, card.invite, ...card.slogan, first, second, card.host, '…', ...card.dishes, ...card.shown.map((p) => p.title)].join(''));
  const { canvas, ctx, inner } = canvasFor(card.size);
  const frames = profileFrames(card.style, card.size, card.shown, card.style === 'menu' ? card.dishes.length : 0, card.arrangement);
  const [face, ...images] = await Promise.all([
    card.style === 'menu' || card.style === 'art' ? null : card.avatar(),
    ...card.shown.map((p, i) => card.load(fileFor(p, frames.photos[i]!))),
  ]);
  images.forEach((image, i) => photo(ctx, image!, frames.photos[i]!));

  const centerX = inner.x + inner.width / 2;
  // 名字最長 20 個字：先縮小，還放不下才截斷
  const heading = (px: number, maxWidth: number) => {
    fitFont(ctx, card.title, px, maxWidth, 30);
    const text = oneLine(ctx, card.title, maxWidth);
    return { text, width: ctx.measureText(text).width };
  };

  if (card.style === 'art') {
    const { y } = frames.code;
    artwork(ctx, CARD_ART[card.arrangement % CARD_ART.length]!, { ...ART_BOX, x: centerX - ART_BOX.width / 2, y });
    const { text } = heading(72, inner.width);
    line(ctx, text, centerX, y + 436, 88, INK, 'center');
    font(ctx, 36);
    line(ctx, card.invite, centerX, y + 528, 52, MUTED, 'center');
    const width = spelled(ctx, card.code, 130, 14, (w) => centerX - w / 2, y + 604, 150);
    underline(ctx, centerX, y + 758, width);
    font(ctx, 28);
    line(ctx, first, centerX, y + 804, 44, MUTED, 'center');
    line(ctx, second, centerX, y + 848, 44, MUTED, 'center');
  } else if (card.style === 'code') {
    const { y } = frames.code;
    avatar(ctx, face ?? null, card.name, centerX - BIG_AVATAR / 2, y, BIG_AVATAR);
    const { text } = heading(60, inner.width);
    line(ctx, text, centerX, y + 188, 76, INK, 'center');
    font(ctx, 36);
    line(ctx, card.invite, centerX, y + 264, 52, MUTED, 'center');
    const width = spelled(ctx, card.code, 150, 15, (w) => centerX - w / 2, y + 344, 170);
    underline(ctx, centerX, y + 518, width);
    font(ctx, 28);
    line(ctx, first, centerX, y + 552, 44, MUTED, 'center');
    line(ctx, second, centerX, y + 596, 44, MUTED, 'center');
    frames.names.forEach((at, i) => line(ctx, oneLine(ctx, card.shown[i]!.title, at.width), at.x + at.width / 2, at.y, at.height, INK, 'center'));
  } else {
    if (card.style === 'photos') {
      avatar(ctx, face ?? null, card.name, inner.x, inner.y, AVATAR);
      const x = inner.x + AVATAR + 28;
      const { text, width } = heading(60, inner.width - AVATAR - 28);
      line(ctx, text, x, inner.y + 6, 76, INK);
      underline(ctx, x + width / 2, inner.y + 84, width);
    } else if (card.style === 'words') {
      // 兩行大字靠左，在代號列上面的空間置中；下面是頭像與名字
      const top = inner.y + Math.floor((frames.code.y - inner.y - 800) / 2);
      font(ctx, 240);
      card.slogan.forEach((text, i) => line(ctx, text, inner.x - 8, top + i * 270, 270, INK));
      const width = ctx.measureText(card.slogan[1]).width;
      underline(ctx, inner.x + width / 2, top + 560, width);
      avatar(ctx, face ?? null, card.name, inner.x, top + 660, AVATAR);
      const x = inner.x + AVATAR + 28;
      const { text } = heading(52, inner.width - AVATAR - 28);
      line(ctx, text, x, top + 660, 64, INK);
      font(ctx, 32);
      line(ctx, card.invite, x, top + 726, 44, MUTED);
    } else {
      const { text, width } = heading(72, inner.width);
      line(ctx, text, centerX, inner.y, 88, INK, 'center');
      underline(ctx, centerX, inner.y + 92, width);
      ctx.strokeStyle = DOTTED;
      ctx.lineWidth = 2;
      ctx.setLineDash([2, 6]);
      font(ctx, 46);
      frames.names.forEach((at, i) => {
        line(ctx, oneLine(ctx, card.dishes[i]!, at.width), at.x, at.y, at.height - 4, INK);
        ctx.beginPath();
        ctx.moveTo(at.x, at.y + at.height - 2);
        ctx.lineTo(at.x + at.width, at.y + at.height - 2);
        ctx.stroke();
      });
      ctx.setLineDash([]);
    }
    const { x, y, width } = frames.code;
    font(ctx, 28);
    line(ctx, card.codeLabel, x, y, 40, MUTED);
    // 兩行說明靠右的一塊，左緣對齊
    const howX = x + width - Math.max(ctx.measureText(first).width, ctx.measureText(second).width);
    line(ctx, first, howX, y + 38, 44, MUTED);
    line(ctx, second, howX, y + 82, 44, MUTED);
    spelled(ctx, card.code, 88, 9, () => x, y + 40, 96);
  }
  footer(ctx, inner, card.host);
  return { blob: await toJpeg(canvas), photos: card.shown.map((p, i) => ({ id: p.id, rect: frames.photos[i]! })) };
}
