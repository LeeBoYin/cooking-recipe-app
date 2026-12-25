import '../../i18n/privacy.ts';
import { t, type PlainTextKey } from '../../i18n/index.ts';

// 寄信的地址是公開的聯絡方式（02 M）。
export const CONTACT_EMAIL = 'leeboyin@gmail.com';

const SECTIONS = ['stored', 'ai', 'visibility', 'admin', 'feedback', 'events', 'where', 'delete'] as const;

export function PrivacyBody() {
  return (
    <div className="flex flex-col gap-7 pb-[calc(48px+env(safe-area-inset-bottom))]">
      <div className="flex flex-col gap-2">
        <p className="m-0 text-body leading-relaxed text-ink">{t('privacy.intro')}</p>
        <p className="m-0 text-small text-ink-muted">{t('privacy.updated')}</p>
      </div>
      {SECTIONS.map((id) => (
        <section key={id} className="flex flex-col gap-2">
          <h2 className="m-0 text-list font-bold text-ink">{t(`privacy.${id}.title` as PlainTextKey)}</h2>
          <p className="m-0 whitespace-pre-line text-body leading-relaxed text-ink">
            {t(`privacy.${id}.body` as PlainTextKey)}
          </p>
        </section>
      ))}
      <section className="flex flex-col gap-2">
        <h2 className="m-0 text-list font-bold text-ink">{t('privacy.contact.title')}</h2>
        <p className="m-0 text-body leading-relaxed text-ink">
          {t('privacy.contact.body')}
          <a href={`mailto:${CONTACT_EMAIL}`} className="break-all text-brand-text underline underline-offset-2">
            {CONTACT_EMAIL}
          </a>
        </p>
      </section>
    </div>
  );
}
