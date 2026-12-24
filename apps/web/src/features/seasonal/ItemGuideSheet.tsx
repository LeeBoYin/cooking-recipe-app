import type { ItemGuide, SeasonalLink } from '../../data/seasonal.ts';
import { t } from '../../i18n/index.ts';
import { Sheet } from '../../ui/Sheet.tsx';
import { Icon } from '../shell/Icon.tsx';
import { linkSource } from './model.ts';

const FIELDS = ['season', 'pick', 'store', 'use'] as const;

// 食材介紹的抽屜（17〈食材介紹的抽屜〉）：介紹、可以做成、延伸閱讀。照片等每一樣都備齊才放
export function ItemGuideSheet({ guide, links, onLinkOpen, onClose }: {
  guide: ItemGuide;
  links: SeasonalLink[];
  onLinkOpen?: () => void;
  onClose: () => void;
}) {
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
      {links.length > 0 && (
        <section className="flex flex-col gap-1">
          <h3 className="m-0 text-body font-bold">{t('seasonal.guide.links')}</h3>
          <ul className="m-0 flex list-none flex-col p-0">
            {links.map((link) => (
              <li key={link.url} className="border-0 border-t border-solid border-divider first:border-t-0">
                <a
                  href={link.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={onLinkOpen}
                  className="flex min-h-11 items-center gap-3 py-2 text-ink no-underline"
                >
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="line-clamp-2 break-words text-body">{link.title}</span>
                    <span className="text-caption text-ink-muted">{linkSource(link)}</span>
                  </span>
                  <Icon name="external" size={18} className="shrink-0 text-ink-muted" />
                </a>
              </li>
            ))}
          </ul>
        </section>
      )}
    </Sheet>
  );
}
