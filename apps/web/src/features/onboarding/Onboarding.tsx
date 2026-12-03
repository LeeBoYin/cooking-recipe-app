import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { useMySettings, useUpdateSettings } from '../../data/hooks.ts';
import { track } from '../../data/track.ts';
import { t } from '../../i18n/index.ts';
import { DoneStep } from './DoneStep.tsx';
import { FirstCookStep } from './FirstCookStep.tsx';
import { InstallStep } from './InstallStep.tsx';
import { InviterCooksStep } from './InviterCooksStep.tsx';
import { isLastStep, nextStepId, type StepId } from './steps.ts';
import { VisionStep } from './VisionStep.tsx';

// 新手引導（12 第三節）。登入後 onboarding_completed_at 是空的就進來；做完的步驟記在 onboarding_completed_steps，
// 再進來時跳過。走完最後一步才填 onboarding_completed_at。
export function Onboarding() {
  const settings = useMySettings();
  if (settings.isPending) return null;
  if (settings.isError || !settings.data) {
    return <p role="alert" className="m-0 px-5 pt-16 text-center text-caption text-error">{t('onboarding.loadError')}</p>;
  }
  return <Steps completed={settings.data.onboarding_completed_steps} />;
}

function Steps({ completed }: { completed: string[] }) {
  const navigate = useNavigate();
  const update = useUpdateSettings();
  const [current, setCurrent] = useState<StepId | null>(() => nextStepId(null, completed));
  const [done, setDone] = useState<string[]>(completed);

  // mark：記成已完成（自動跳過的步驟不記）
  const advance = useCallback(
    (id: StepId, mark: boolean, action: 'complete' | 'skip' = 'complete', go = true) => {
      if (mark) track('onboarding.step', { step: id, action }); // 自動跳過的步驟（沒顯示）不記
      const steps = mark && !done.includes(id) ? [...done, id] : done;
      const next = nextStepId(id, steps);
      const patch = {
        ...(steps !== done ? { onboarding_completed_steps: steps } : {}),
        ...(next === null && isLastStep(id) ? { onboarding_completed_at: new Date().toISOString() } : {}),
      };
      if (Object.keys(patch).length > 0) update.mutate(patch);
      setDone(steps);
      if (!go) return; // 呼叫端自己接著帶去別的畫面
      if (next) setCurrent(next);
      else void navigate('/', { replace: true });
    },
    [done, update, navigate],
  );

  // 產品事件：每一步顯示時記一次開始
  useEffect(() => {
    if (current) track('onboarding.step', { step: current, action: 'start' });
  }, [current]);

  if (current === null) return null;
  return (
    <div className="mx-auto flex min-h-dvh max-w-[560px] flex-col gap-4 px-5 pt-[calc(16px+env(safe-area-inset-top))] pb-[max(env(safe-area-inset-bottom),24px)]">
      {current === 'vision' && <VisionStep onDone={() => advance('vision', true)} onSkip={() => advance('vision', true, 'skip')} />}
      {current === 'install' && <InstallStep onDone={() => advance('install', true)} onAutoSkip={() => advance('install', false)} />}
      {current === 'inviter_cooks' && (
        <InviterCooksStep onDone={() => advance('inviter_cooks', true)} onAutoSkip={() => advance('inviter_cooks', false)} />
      )}
      {current === 'first_cook' && (
        <FirstCookStep
          onPicked={() => advance('first_cook', true, 'complete', false)}
          onSkip={() => {
            track('onboarding.step', { step: 'first_cook', action: 'skip' });
            advance('first_cook', false);
          }}
        />
      )}
      {current === 'done' && <DoneStep onStart={() => advance('done', true)} />}
    </div>
  );
}
