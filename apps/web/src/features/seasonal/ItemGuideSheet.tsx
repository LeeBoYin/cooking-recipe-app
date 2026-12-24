import type { ItemGuide } from '../../data/seasonal.ts';
import { t } from '../../i18n/index.ts';
import { Sheet } from '../../ui/Sheet.tsx';

const FIELDS = ['season', 'pick', 'store', 'use'] as const;

// 食材介紹的抽屜（17〈食材介紹的抽屜〉）：介紹與可以做成。照片等每一樣都備齊才放
export function ItemGuideSheet({ guide, onClose }: { guide: ItemGuide; onClose: () => void }) {
  return (
    <Sheet label={guide.name} onClose={onClose}>
      <h2 className="m-0 text-card-title font-bold">{guide.name}</h2>
      <p className="m-0 text-body">{guide.about}</p>
      <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-3 gap-y-2 text-body">
        {FIELDS.map((field) => (
          <div key={field} className="contents">
            <dt className="font-bold">{t(`seasonal.guide.${field}`)}</dt>
            <dd className="m-0">{guide[field]}</dd>
          </div>
        ))}
      </dl>
      {/* 一行文字，不做成標籤，看起來才不像可以點 */}
      <section className="flex flex-col gap-1">
        <h3 className="m-0 text-body font-bold">{t('seasonal.guide.makes')}</h3>
        <p className="m-0 text-body">{guide.makes.join('、')}</p>
      </section>
    </Sheet>
  );
}
