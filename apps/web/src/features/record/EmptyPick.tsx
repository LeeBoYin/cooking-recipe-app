import type { ReactNode } from 'react';
import { t } from '../../i18n/index.ts';
import { Button } from '../../ui/Button.tsx';
import { BottomActionBar } from '../shell/BottomActionBar.tsx';
import { TopBar } from '../shell/SubPage.tsx';
import { FirstStepMenu, type FirstStepMenuProps } from './FirstStepMenu.tsx';

// 4 格料理線條插圖（碗、鍋、盤子、筷子）：`line` 色、2px 圓頭線條，表示這裡要放照片
const DRAWINGS: ReactNode[] = [
  // 碗
  <g key="bowl"><path d="M10 26h44a22 22 0 01-44 0z" /><path d="M24 54h16M26 18c0-4 4-4 4-8M36 18c0-4 4-4 4-8" /></g>,
  // 鍋
  <g key="pot"><path d="M14 26h36v18a8 8 0 01-8 8H22a8 8 0 01-8-8zM8 32h6M50 32h6M24 20c0-3 3-4 8-4s8 1 8 4" /></g>,
  // 盤子
  <g key="plate"><ellipse cx="32" cy="34" rx="24" ry="14" /><ellipse cx="32" cy="34" rx="14" ry="7" /></g>,
  // 筷子
  <g key="chopsticks"><path d="M14 52L40 10M24 54L50 12" /></g>,
];

// 5a-0 還沒選照片：按「發一筆紀錄」「我做了」「又做了一次」先進到這裡，在系統的照片選擇器按了取消也回到這裡（17 第四節）
export function EmptyPick({ onPick, onBack, menu }: { onPick: () => void; onBack?: () => void; menu: FirstStepMenuProps }) {
  return (
    <section>
      <TopBar title={t('record.write.title')} onBack={onBack} right={<FirstStepMenu {...menu} />} />
      <div className="flex flex-col items-center gap-5 px-6 pt-8 text-center">
        <div className="grid w-full max-w-[280px] grid-cols-2 gap-3 text-line" aria-hidden="true">
          {DRAWINGS.map((drawing, i) => (
            <div key={i} className="flex aspect-square items-center justify-center rounded-card bg-surface">
              <svg viewBox="0 0 64 64" width="56%" height="56%" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                {drawing}
              </svg>
            </div>
          ))}
        </div>
        <div className="flex flex-col gap-2">
          <h2 className="m-0 text-card-title font-bold">{t('record.empty.title')}</h2>
          <p className="m-0 text-caption text-ink-muted">{t('record.empty.hint')}</p>
        </div>
      </div>
      <BottomActionBar primary={<Button onClick={onPick}>{t('record.pick')}</Button>} />
    </section>
  );
}
