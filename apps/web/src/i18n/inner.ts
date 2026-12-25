// 內頁的文字：不在啟動檔裡、又用到 zh-TW.inner.ts 的進入點，第一個 import 這個檔案
import { addTexts } from './index.ts';
import { zhTWInner } from './zh-TW.inner.ts';

addTexts(zhTWInner);
