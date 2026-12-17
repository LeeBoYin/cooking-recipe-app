// 管理後台一載入就先補上它的文字（AdminApp 的第一個 import）
import { addTexts } from './index.ts';
import { zhTWAdmin } from './zh-TW.admin.ts';

addTexts(zhTWAdmin);
