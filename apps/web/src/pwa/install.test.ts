import { describe, expect, it } from 'vitest';
import { guideBrowser } from './install.ts';

const IOS = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko)';
const ANDROID = 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko)';

describe('guideBrowser', () => {
  it.each([
    ['Safari 27', `${IOS} Version/27.2 Mobile/15E148 Safari/604.1`, 'ios.safari27'],
    ['Safari 28（比 27 新的照 27）', `${IOS} Version/28.0 Mobile/15E148 Safari/604.1`, 'ios.safari27'],
    ['Safari 26', `${IOS} Version/26.0 Mobile/15E148 Safari/604.1`, 'ios.safari26'],
    ['Safari 18', `${IOS} Version/18.6 Mobile/15E148 Safari/604.1`, 'ios.safari'],
    ['iPad 的 Safari 27（工具列有分享鈕）', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.2 Safari/605.1.15', 'ios.safari'],
    ['Chrome', `${IOS} CriOS/143.0.0.0 Mobile/15E148 Safari/604.1`, 'ios.chrome'],
    ['iPad 的 Chrome（電腦版網站）', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/143 Version/11.1.1 Safari/605.1.15', 'ios.chrome'],
    ['Edge', `${IOS} Version/18.0 EdgiOS/143.0.0.0 Mobile/15E148 Safari/604.1`, 'ios.other'],
    ['Firefox', `${IOS} FxiOS/146.0 Mobile/15E148 Safari/605.1.15`, 'ios.other'],
    ['App 內建的瀏覽器', `${IOS} Mobile/15E148 Instagram 458.0`, 'ios.other'],
  ])('iPhone：%s', (_, ua, want) => expect(guideBrowser(ua, true)).toBe(want));

  it.each([
    ['Chrome', `${ANDROID} Chrome/143.0.0.0 Mobile Safari/537.36`, 'android.chrome'],
    ['三星瀏覽器', `${ANDROID} SamsungBrowser/29.0 Chrome/136.0.0.0 Mobile Safari/537.36`, 'android.other'],
    ['Edge', `${ANDROID} Chrome/143.0.0.0 Mobile Safari/537.36 EdgA/143.0.0.0`, 'android.other'],
    ['Firefox', 'Mozilla/5.0 (Android 15; Mobile; rv:146.0) Gecko/146.0 Firefox/146.0', 'android.other'],
  ])('Android：%s', (_, ua, want) => expect(guideBrowser(ua, false)).toBe(want));
});
