import { t } from '../i18n/index.ts';
import { guideBrowser, isIos } from './install.ts';

const ShareIcon = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="inline align-[-3px]">
    <path d="M12 3v12M8 7l4-4 4 4M5 12v7h14v-7" />
  </svg>
);

// 「加到主畫面」的圖文教學三步驟（iPhone，以及 Android 沒有系統安裝提示時的手動做法）。
// 第一步依瀏覽器換說法；第二步只有 iPhone 的 Safari 另外寫（分享選單先開一半，要展開才看得到）；第三步同一個平台都一樣。
// 新手引導、「我和朋友」頁、動態的提醒小卡與推播說明面板共用
export function InstallGuide() {
  const ios = isIos();
  const platform = ios ? 'ios' : 'android';
  const first = guideBrowser(navigator.userAgent, ios);
  const second = first === 'ios.safari27' || first === 'ios.safari26' || first === 'ios.safari' ? (`${first}.2` as const) : (`${platform}.2` as const);
  return (
    <ol className="m-0 flex list-none flex-col gap-4 rounded-card bg-surface p-4">
      {([`${first}.1`, second, `${platform}.3`] as const).map((step, i) => (
        <li key={step} className="flex items-start gap-3">
          <span className="grid size-7 shrink-0 place-items-center rounded-full bg-brand text-[14px] font-bold text-on-brand">{i + 1}</span>
          <div className="flex flex-col gap-1">
            <b className="text-body">
              {t(`onboarding.install.${step}`)}
              {i === 0 && ios && <> <ShareIcon /></>}
            </b>
            {step !== 'ios.safari.1' && <span className="text-caption leading-normal text-ink-muted">{t(`onboarding.install.${step}.hint`)}</span>}
          </div>
        </li>
      ))}
    </ol>
  );
}
