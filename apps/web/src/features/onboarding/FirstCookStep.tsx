import { useEffect } from 'react';
import { newId } from '@zhusha/core';
import { useNavigate } from 'react-router';
import { t } from '../../i18n/index.ts';
import { preloadWebpEncoder } from '../../photos/encode.ts';
import { openPhotoPicker, setPickedFiles } from '../record/pickPhotos.ts';

// ⑤ 發第一道菜（12 ⑤）：開系統的照片選擇器，選好就接到一般的發紀錄流程；手機裡沒有料理照片就按「之後再說」。
// onPicked：選好照片了（記成已完成）；onSkip：之後再說。
export function FirstCookStep({ onPicked, onSkip }: { onPicked: () => void; onSkip: () => void }) {
  const navigate = useNavigate();
  // 先預載 WebP 轉檔程式（iPhone 的 Safari 才需要）
  useEffect(() => {
    void preloadWebpEncoder().catch(() => undefined);
  }, []);

  // 要在點擊的事件裡同步開選擇器，iPhone 才肯開
  const pick = () =>
    openPhotoPicker((files) => {
      setPickedFiles(files);
      onPicked();
      void navigate(`/record/${newId()}`);
    });

  return (
    <div className="flex flex-1 flex-col gap-4">
      <h1 className="m-0 pt-4 text-title leading-[1.4]">{t('onboarding.firstCook.title')}</h1>
      <p className="m-0 text-list leading-relaxed text-ink-muted">{t('onboarding.firstCook.body')}</p>
      <div className="mt-auto flex flex-col gap-1">
        <button type="button" onClick={pick} className="h-12 rounded-card border-0 bg-brand font-[inherit] text-body font-bold text-on-brand">
          {t('onboarding.firstCook.pick')}
        </button>
        <button type="button" onClick={onSkip} className="h-11 border-0 bg-transparent font-[inherit] text-list text-ink-muted">
          {t('onboarding.firstCook.later')}
        </button>
      </div>
    </div>
  );
}
