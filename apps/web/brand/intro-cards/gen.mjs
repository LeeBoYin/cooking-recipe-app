// 介紹圖卡（10 頁、1080×1080）的原稿：文字寫在 pages，字標用 App 同一份路徑。
// 重新輸出：node apps/web/brand/intro-cards/gen.mjs（需要 Node 24、Google Chrome，載入 Google Fonts 的「芫荽」Iansui）
// 環境變數 CHROME 可指定 Chrome 的路徑
import * as w from "../../src/ui/wordmarkPaths.ts";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
const here = path.dirname(new URL(import.meta.url).pathname);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "intro-cards-"));
const chrome = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const mark = (h)=>`<svg viewBox="${w.WORDMARK_VIEWBOX}" height="${h}" width="${h*81/32}" xmlns="http://www.w3.org/2000/svg"><path fill="#111" stroke="#111" stroke-width="${w.WORDMARK_GLYPH_STROKE}" stroke-linejoin="round" transform="${w.WORDMARK_GLYPH_TRANSFORM}" d="${w.WORDMARK_GLYPH}"/><path fill="#E2553B" transform="${w.WORDMARK_FLAME_TRANSFORM}" d="${w.WORDMARK_FLAME}"/></svg>`;
const pages=[
 ["有些菜，<br>只想給對的人看。","做了一桌菜，想分享，<br>又不想讓那麼多人看到。"],
 ["一般的社群，<br>有點太大了。","一張晚餐照發出去，<br>不知道會被誰看到，<br>也不知道我真正想給的那個人，<br>有沒有看見。"],
 ["我身邊有幾個<br>很會做菜的朋友。","可是在大平台上，<br>他們煮的菜，我常常沒看到，<br>也錯過了好多他們的拿手菜。"],
 ["我想要的，<br>其實很小。","就幾個朋友的小圈子。<br>不追求曝光，也不在意幾個讚，<br>只想被重要的人看到。"],
 ["有些朋友，<br>不在社群<br>分享做菜。","認識很久的同學、同事，<br>我可能從來沒看過<br>他們做菜的樣子。"],
 ["備料的照片，<br>也想好好放著。","切好的蔥、排整齊的調味料、<br>煮到一半的鍋子。<br>放在大平台有點吵，在朋友之間，<br>這些才是最有味道的地方。"],
 ["按讚看過，<br>聊過就過去。","那道菜上次怎麼做的？<br>想找回來，卻翻不到。<br>我想要一個地方，讓做過的菜<br>一次一次留下來，慢慢變成自己的。"],
 ["一邊做，<br>一邊變得更會。","看朋友今天煮了什麼，換我也試試；<br>把想做的菜收起來，互相推薦。<br>慢慢地，更懂自己愛什麼味道，<br>也更懂朋友的口味，<br>見面就有說不完的話。"],
 ["原來你也有<br>一套拿手菜。","原來同事的炒飯這麼好吃。<br>下次來我家，一起做吧。"],
 ["今天，煮什麼？","朋友之間，<br>一起把菜越做越好。"],
];
const underline=`<svg class="line" viewBox="0 0 480 24" xmlns="http://www.w3.org/2000/svg"><path d="M6 15 C 70 5, 120 20, 190 11 S 320 5, 380 13 S 450 18, 474 8" fill="none" stroke="#E2553B" stroke-width="7" stroke-linecap="round"/></svg>`;
pages.forEach(([big,small],i)=>{
 const last=i===pages.length-1;
 const pos = last ? "top:0;bottom:60px;justify-content:center" : "top:250px;bottom:0;justify-content:flex-start";
 fs.writeFileSync(path.join(tmp, `p${i+1}.html`),`<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Iansui&display=swap">
<style>
*{margin:0;box-sizing:border-box}
body{width:1080px;height:1080px;background:#fff;color:#111;font-family:"Iansui","PingFang TC",sans-serif;position:relative;overflow:hidden}
.main{position:absolute;left:0;right:0;${pos};display:flex;flex-direction:column;align-items:center;text-align:center;padding:0 90px}
h1{font-weight:400;font-size:${last?112:104}px;line-height:1.28;letter-spacing:4px;white-space:nowrap}
.line{display:block;margin:20px auto 0;width:${last?440:400}px;height:24px}
p{margin-top:52px;font-size:40px;line-height:1.7;color:#6B6B6B;letter-spacing:3px;white-space:nowrap}
.mark{position:absolute;right:80px;bottom:72px}
</style></head><body><div class="main"><h1>${big}</h1>${underline}<p>${small}</p></div>${last?`<div class="mark">${mark(88)}</div>`:""}</body></html>`);
});

for (let i = 1; i <= pages.length; i++) {
  execFileSync(chrome, ["--headless=new", "--disable-gpu", "--hide-scrollbars", "--window-size=1080,1080", "--virtual-time-budget=15000",
    `--screenshot=${path.join(here, `intro-${String(i).padStart(2, "0")}.png`)}`, `file://${path.join(tmp, `p${i}.html`)}`], { stdio: "ignore" });
}
fs.rmSync(tmp, { recursive: true });
